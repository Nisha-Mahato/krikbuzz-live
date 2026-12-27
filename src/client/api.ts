import type {
  Bucket,
  ChatMessage,
  LeaderboardEntry,
  MatchDetail,
  PredictionRow,
  PublicUser
} from '../shared/types';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly payload: unknown;

  constructor(status: number, message: string, code?: string, payload?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

interface RequestOptions {
  method?: string;
  token?: string | null;
  body?: unknown;
  timeoutMs?: number;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<{ data: T; response: Response }> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000);
  try {
    const response = await fetch(path, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {})
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });
    let payload: unknown = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      const err = (payload ?? {}) as { error?: string; code?: string };
      throw new ApiError(response.status, err.error || `Request failed (${response.status})`, err.code, payload);
    }
    return { data: payload as T, response };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error).name === 'AbortError') {
      throw new ApiError(0, 'The request timed out. Check your connection and try again.', 'TIMEOUT');
    }
    throw new ApiError(0, 'Network unavailable. Check your connection and try again.', 'NETWORK');
  } finally {
    window.clearTimeout(timeout);
  }
}

export interface AuthResponse {
  token: string;
  user: PublicUser;
}

export async function signup(input: { email: string; password: string; name: string }): Promise<AuthResponse> {
  const { data } = await request<AuthResponse>('/api/auth/signup', { method: 'POST', body: input });
  return data;
}

export async function login(input: { email: string; password: string }): Promise<AuthResponse> {
  const { data } = await request<AuthResponse>('/api/auth/login', { method: 'POST', body: input });
  return data;
}

export async function fetchMe(token: string): Promise<PublicUser> {
  const { data } = await request<{ user: PublicUser }>('/api/auth/me', { token });
  return data.user;
}

export async function fetchMatch(token?: string | null): Promise<MatchDetail> {
  const { data } = await request<MatchDetail>('/api/matches/demo', { token });
  return data;
}

export async function fetchChat(limit = 60): Promise<ChatMessage[]> {
  const { data } = await request<ChatMessage[] | { messages: ChatMessage[] }>(`/api/matches/demo/chat?limit=${limit}`);
  return Array.isArray(data) ? data : data.messages;
}

export interface AskResult {
  answer: string;
  source: string;
}

export async function askMatch(question: string, token?: string | null): Promise<AskResult> {
  const { data, response } = await request<{ answer: string }>('/api/matches/demo/ask', {
    method: 'POST',
    token,
    body: { question },
    timeoutMs: 15_000
  });
  return { answer: data.answer, source: response.headers.get('X-Answer-Source') ?? 'data' };
}

export async function submitPrediction(
  token: string,
  input: { innings: number; over: number; bucket: Bucket }
): Promise<PredictionRow> {
  const { data } = await request<{ prediction: PredictionRow }>('/api/matches/demo/predictions', {
    method: 'POST',
    token,
    body: input
  });
  return data.prediction;
}

export async function sendChat(token: string, text: string): Promise<ChatMessage> {
  const { data } = await request<{ message: ChatMessage }>('/api/matches/demo/chat', {
    method: 'POST',
    token,
    body: { text },
    timeoutMs: 15_000
  });
  return data.message;
}

export async function fetchLeaderboard(): Promise<LeaderboardEntry[]> {
  const { data } = await request<LeaderboardEntry[] | { leaderboard: LeaderboardEntry[] }>(
    '/api/matches/demo/leaderboard'
  );
  return Array.isArray(data) ? data : data.leaderboard;
}

export async function triggerSimulate(token: string): Promise<void> {
  await request('/api/matches/demo/simulate', { method: 'POST', token, body: {} });
}

export interface PushKeyResponse {
  enabled: boolean;
  publicKey: string | null;
}

export interface PushSubscriptionPayload {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export async function fetchPushKey(): Promise<PushKeyResponse> {
  const { data } = await request<PushKeyResponse>('/api/push/key');
  return data;
}

export async function subscribePush(token: string, subscription: PushSubscriptionPayload): Promise<void> {
  await request('/api/push/subscribe', { method: 'POST', token, body: subscription });
}

export async function unsubscribePush(token: string, endpoint: string): Promise<void> {
  await request('/api/push/unsubscribe', { method: 'POST', token, body: { endpoint } });
}
