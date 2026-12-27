import { FormEvent, useEffect, useRef, useState } from 'react';
import { AlertCircle, Mic, MicOff, Send, ShieldCheck, Sparkles } from 'lucide-react';
import * as api from '../api';

interface SpeechResultLike {
  isFinal: boolean;
  0?: { transcript?: string };
}
interface SpeechEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechResultLike>;
}
interface SpeechErrorLike {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechEventLike) => void) | null;
  onerror: ((event: SpeechErrorLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface AskPanelProps {
  token: string | null;
}

interface QAEntry {
  id: number;
  question: string;
  answer: string;
  source: string;
}

const SUGGESTIONS = [
  "Who is the top scorer?",
  "What's the run rate?",
  "What happened in the last over?",
  "Who has the most wickets?"
];

function sourceLabel(source: string): string {
  if (source === 'llm') return 'AI wording · facts from stored data';
  if (source === 'refusal') return 'Outside the stored scorecard';
  if (source === 'template') return 'From stored match data';
  return 'From stored match data';
}

export function AskPanel({ token }: AskPanelProps): JSX.Element {
  const [question, setQuestion] = useState('');
  const [entries, setEntries] = useState<QAEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const idRef = useRef(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    setVoiceSupported(Boolean(getSpeechRecognitionCtor()));
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {
        // already stopped
      }
      try {
        window.speechSynthesis?.cancel();
      } catch {
        // speech synthesis unavailable
      }
    };
  }, []);

  const run = async (raw: string, speakAnswer = false): Promise<void> => {
    const q = raw.trim();
    if (q.length < 2 || loading) return;
    setLoading(true);
    setError(null);
    setVoiceError(null);
    try {
      const result = await api.askMatch(q, token);
      idRef.current += 1;
      setEntries((prev) => [{ id: idRef.current, question: q, answer: result.answer, source: result.source }, ...prev].slice(0, 3));
      setQuestion('');
      if (speakAnswer && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(result.answer);
          utterance.lang = 'en-IN';
          utterance.rate = 1.02;
          window.speechSynthesis.speak(utterance);
        } catch {
          // Speaking the answer is best-effort only.
        }
      }
    } catch (err) {
      setError((err as Error).message || 'Could not get an answer right now.');
    } finally {
      setLoading(false);
    }
  };

  const startListening = (): void => {
    if (loading) return;
    setVoiceError(null);
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }
    try {
      const recognition = new Ctor();
      recognitionRef.current = recognition;
      recognition.lang = 'en-IN';
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      let finalTranscript = '';
      let latestTranscript = '';

      recognition.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res?.[0]?.transcript ?? '';
          if (res?.isFinal) finalTranscript += text;
          else interim += text;
        }
        const combined = `${finalTranscript} ${interim}`.trim();
        if (combined) {
          latestTranscript = combined;
          setQuestion(combined.slice(0, 400));
        }
      };
      recognition.onerror = (event) => {
        setListening(false);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setVoiceError('Microphone permission was blocked. Allow microphone access and tap the mic again.');
        } else if (event.error === 'no-speech') {
          setVoiceError('I did not hear anything. Tap the mic and try again.');
        } else if (event.error !== 'aborted') {
          setVoiceError('Voice input failed. Please try again.');
        }
      };
      recognition.onend = () => {
        setListening(false);
        recognitionRef.current = null;
        const transcript = (finalTranscript || latestTranscript).trim();
        if (transcript) {
          setQuestion(transcript.slice(0, 400));
          void run(transcript, true);
        }
      };
      recognition.start();
      setListening(true);
    } catch {
      setListening(false);
      setVoiceError('Voice input could not start. Please try again.');
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void run(question);
  };

  const latest = entries[0] ?? null;
  const older = entries.slice(1);

  return (
    <section className="card card-pad" aria-labelledby="ask-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-lime-400/25 bg-lime-400/10 text-lime-300">
            <Sparkles className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 id="ask-heading" className="font-display text-2xl font-bold leading-none tracking-wide text-white">
              Ask the match
            </h2>
            <p className="mt-1 text-xs text-white/45">Answers computed from every stored ball. No made-up stats.</p>
          </div>
        </div>
        <span className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-white/45 sm:inline-flex">
          <ShieldCheck className="h-3 w-3 text-lime-400" aria-hidden="true" />
          Data-first
        </span>
      </div>

      <div className="mt-4 rounded-xl border border-white/[0.07] bg-pitch-950/45 p-3.5">
        <div aria-live="polite" aria-atomic="true">
          {loading ? (
            <div className="space-y-2">
              <div className="skeleton h-3 w-24" />
              <div className="skeleton h-4 w-full" />
              <div className="skeleton h-4 w-4/5" />
              <p className="pt-1 text-xs text-white/40">Checking the scorecard…</p>
            </div>
          ) : latest ? (
            <div key={latest.id} className="animate-rise">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs font-semibold text-white/55">{latest.question}</p>
                <span
                  className={`shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                    latest.source === 'llm'
                      ? 'bg-lime-400/15 text-lime-300'
                      : latest.source === 'refusal'
                        ? 'bg-amber-400/15 text-amber-300'
                        : 'bg-white/[0.06] text-white/45'
                  }`}
                >
                  {latest.source === 'llm' ? 'AI phrased' : latest.source === 'refusal' ? 'Guardrail' : 'Verified'}
                </span>
              </div>
              <p className="mt-2 text-[15px] font-medium leading-relaxed text-white/90">{latest.answer}</p>
              <p className="mt-2.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/35">
                <ShieldCheck className="h-3 w-3 text-lime-400/80" aria-hidden="true" />
                {sourceLabel(latest.source)}
              </p>
            </div>
          ) : (
            <div className="flex items-start gap-2.5 text-sm text-white/55">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-lime-400/80" aria-hidden="true" />
              <p>
                Ask about the score, a player, the last over or the prediction race. If the scorecard doesn&apos;t hold
                the answer, I&apos;ll say so.
              </p>
            </div>
          )}
        </div>

        {older.length > 0 ? (
          <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-3">
            {older.map((entry) => (
              <div key={entry.id} className="text-xs leading-relaxed">
                <p className="font-semibold text-white/40">{entry.question}</p>
                <p className="mt-0.5 text-white/55">{entry.answer}</p>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {error ? (
        <p className="mt-3 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-400/[0.07] px-3 py-2 text-xs font-medium text-red-200" role="alert">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}

      <form onSubmit={onSubmit} className="mt-3 flex items-center gap-2">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          className="field flex-1"
          placeholder="Who is the top scorer?"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={400}
          autoComplete="off"
          enterKeyHint="send"
          aria-describedby="ask-help"
        />
        {voiceSupported ? (
          <button
            type="button"
            onClick={startListening}
            disabled={loading}
            aria-label={listening ? 'Stop listening' : 'Ask by voice'}
            aria-pressed={listening}
            title={listening ? 'Listening — tap to stop' : 'Ask by voice'}
            className={`btn h-[42px] w-[42px] shrink-0 !px-0 ${
              listening
                ? 'border border-amber-400/40 bg-amber-400/15 text-amber-200'
                : 'btn-secondary'
            }`}
          >
            {listening ? (
              <MicOff className="h-4 w-4 animate-pulse" aria-hidden="true" />
            ) : (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        ) : null}
        <button
          type="submit"
          className="btn btn-primary h-[42px] shrink-0 !px-4"
          disabled={loading || question.trim().length < 2}
          aria-label="Ask the match"
        >
          {loading ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-pitch-950/30 border-t-pitch-950" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">Ask</span>
        </button>
      </form>
      {listening ? (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] font-semibold text-amber-200/90" role="status" aria-live="polite">
          <span className="h-1.5 w-1.5 animate-soft-pulse rounded-full bg-amber-300" aria-hidden="true" />
          Listening… speak your question. Tap the mic again to stop.
        </p>
      ) : null}
      {voiceError ? (
        <p className="mt-2 flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/[0.07] px-3 py-2 text-xs font-medium text-amber-100" role="alert">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {voiceError}
        </p>
      ) : null}
      <p id="ask-help" className="mt-2 text-[11px] text-white/30">
        Try one of these{voiceSupported ? ' — or tap the mic to ask out loud' : ''}:
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {SUGGESTIONS.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => void run(suggestion)}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-2 text-left text-[11px] font-semibold text-white/60 transition hover:border-lime-400/30 hover:bg-lime-400/[0.07] hover:text-lime-200 disabled:opacity-50 sm:min-h-0 sm:py-1.5"
          >
            {suggestion}
          </button>
        ))}
      </div>
    </section>
  );
}
