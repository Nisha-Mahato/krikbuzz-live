import { config, llmEnabled } from './config';

export type LlmKind = 'commentary' | 'general';

export type LlmResult =
  | { ok: true; text: string; provider: 'groq' | 'gemini' }
  | { ok: false; reason: 'not_configured' | 'rate_limited' | 'timeout' | 'http_error' | 'empty' | 'error'; status?: number };

export interface LlmRequest {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  json?: boolean;
  kind?: LlmKind;
}

interface BudgetWindow {
  global: number[];
  commentary: number[];
  general: number[];
  inFlight: number;
}

const WINDOW_MS = 60_000;
const budget: BudgetWindow = { global: [], commentary: [], general: [], inFlight: 0 };
const commentaryShare = Math.max(0, Math.floor(config.llmMaxCallsPerMinute * 0.6));

function prune(arr: number[], now: number): void {
  while (arr.length > 0 && now - arr[0] >= WINDOW_MS) arr.shift();
}

/** Synchronous check-and-reserve so concurrent requests cannot overspend the free tier. */
function reserve(kind: LlmKind): boolean {
  if (!llmEnabled()) return false;
  const now = Date.now();
  prune(budget.global, now);
  prune(budget.commentary, now);
  prune(budget.general, now);
  const kindArr = kind === 'commentary' ? budget.commentary : budget.general;
  const kindLimit = kind === 'commentary' ? commentaryShare : Math.max(0, config.llmMaxCallsPerMinute - commentaryShare);
  if (budget.inFlight >= 2) return false;
  if (budget.global.length >= config.llmMaxCallsPerMinute) return false;
  if (kindArr.length >= kindLimit) return false;
  budget.global.push(now);
  kindArr.push(now);
  budget.inFlight += 1;
  return true;
}

export function llmStatus(): { configured: boolean; provider: string; model: string; enabled: boolean } {
  return {
    configured: llmEnabled(),
    provider: config.llmProvider,
    model: config.llmProvider === 'groq' ? config.groqModel : config.llmProvider === 'gemini' ? config.geminiModel : 'none',
    enabled: llmEnabled()
  };
}

/** Test helper: reset the in-process rate budget. */
export function resetLlmBudget(): void {
  budget.global = [];
  budget.commentary = [];
  budget.general = [];
  budget.inFlight = 0;
}

function cleanOneLine(text: string): string {
  return text
    .replace(/```[a-z]*|```/gi, '')
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function callGroq(req: LlmRequest, signal: AbortSignal, maxTokens: number): Promise<LlmResult> {
  const res = await fetch(`${config.groqBaseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    signal,
    headers: {
      Authorization: `Bearer ${config.groqKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: config.groqModel,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user }
      ],
      temperature: req.temperature ?? 0.3,
      max_tokens: maxTokens,
      top_p: 1,
      stream: false
    })
  });
  if (!res.ok) {
    return { ok: false, reason: 'http_error', status: res.status };
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = cleanOneLine(data.choices?.[0]?.message?.content ?? '');
  if (!text) return { ok: false, reason: 'empty' };
  return { ok: true, text, provider: 'groq' };
}

async function callGemini(req: LlmRequest, signal: AbortSignal, maxTokens: number): Promise<LlmResult> {
  const url = `${config.geminiBaseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(config.geminiModel)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.geminiKey
    },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [{ text: req.user }] }],
      generationConfig: {
        temperature: req.temperature ?? 0.3,
        maxOutputTokens: maxTokens,
        topP: 0.9,
        ...(req.json ? { responseMimeType: 'application/json' } : {})
      }
    })
  });
  if (!res.ok) {
    return { ok: false, reason: 'http_error', status: res.status };
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };
  const text = cleanOneLine(data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '');
  if (!text) return { ok: false, reason: 'empty' };
  return { ok: true, text, provider: 'gemini' };
}

/**
 * Single entry point for every LLM call. Always bounded by a timeout and an in-process rate budget;
 * callers must have a non-LLM fallback path.
 */
export async function callLlm(req: LlmRequest): Promise<LlmResult> {
  if (!llmEnabled()) return { ok: false, reason: 'not_configured' };
  const kind: LlmKind = req.kind ?? 'general';
  const maxTokens = Math.max(16, Math.min(1024, req.maxTokens ?? 160));
  if (!reserve(kind)) return { ok: false, reason: 'rate_limited' };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.llmTimeoutMs);
  try {
    const result =
      config.llmProvider === 'groq'
        ? await callGroq(req, controller.signal, maxTokens)
        : await callGemini(req, controller.signal, maxTokens);
    if (!result.ok) {
      if (result.reason === 'http_error' && (result.status === 429 || (result.status ?? 0) >= 500)) {
        console.warn(`[llm] ${config.llmProvider} returned ${result.status}; using fallback`);
      }
    }
    return result;
  } catch (err) {
    const name = (err as Error).name;
    if (name === 'AbortError') return { ok: false, reason: 'timeout' };
    console.warn('[llm] request failed:', (err as Error).message);
    return { ok: false, reason: 'error' };
  } finally {
    clearTimeout(timeout);
    budget.inFlight = Math.max(0, budget.inFlight - 1);
  }
}

/** Extract a JSON object/array from an LLM response that may be wrapped in prose or fences. */
export function parseJsonFromLlm(text: string): unknown | null {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstObj = cleaned.indexOf('{');
    const firstArr = cleaned.indexOf('[');
    const starts = [firstObj, firstArr].filter((i) => i >= 0);
    if (starts.length === 0) return null;
    const start = Math.min(...starts);
    const open = cleaned[start];
    const close = open === '{' ? '}' : ']';
    const end = cleaned.lastIndexOf(close);
    if (end <= start) return null;
    try {
      return JSON.parse(cleaned.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}
