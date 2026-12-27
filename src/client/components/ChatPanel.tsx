import { FormEvent, useEffect, useRef, useState } from 'react';
import { AlertCircle, LogIn, MessageCircle, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { ApiError } from '../api';
import type { ConnectionState } from '../hooks/useMatchStream';
import type { ChatMessage, PublicUser } from '../../shared/types';

interface ChatPanelProps {
  messages: ChatMessage[];
  loaded: boolean;
  error: string | null;
  user: PublicUser | null;
  authReady: boolean;
  connection: ConnectionState;
  onSend: (text: string) => Promise<void>;
  onReload: () => void;
  onRequireAuth: (mode: 'login' | 'signup') => void;
}

const AVATAR_STYLES = [
  'bg-sky-400/15 text-sky-300',
  'bg-amber-400/15 text-amber-300',
  'bg-lime-400/15 text-lime-300',
  'bg-fuchsia-400/15 text-fuchsia-300',
  'bg-orange-400/15 text-orange-300',
  'bg-teal-400/15 text-teal-300',
  'bg-indigo-400/15 text-indigo-300'
];

function avatarStyle(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i += 1) sum = (sum + name.charCodeAt(i)) % 997;
  return AVATAR_STYLES[sum % AVATAR_STYLES.length];
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return `${parts[0][0] ?? ''}${parts.length > 1 ? parts[parts.length - 1][0] ?? '' : ''}`.toUpperCase();
}

function timeLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ChatPanel({
  messages,
  loaded,
  error,
  user,
  authReady,
  connection,
  onSend,
  onReload,
  onRequireAuth
}: ChatPanelProps): JSX.Element {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const lastCountRef = useRef(0);

  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const id = window.setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= cooldownUntil) {
        setCooldownUntil(0);
        window.clearInterval(id);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [cooldownUntil]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const grew = messages.length > lastCountRef.current;
    lastCountRef.current = messages.length;
    if (grew && stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    if (loaded && lastCountRef.current === 0) {
      const el = listRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
        lastCountRef.current = messages.length;
      }
    }
  }, [loaded, messages.length]);

  const onScroll = (): void => {
    const el = listRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending || cooldown > 0) return;
    if (!user) {
      onRequireAuth('login');
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      await onSend(trimmed);
      setText('');
      stickToBottomRef.current = true;
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setSendError('Your session has expired. Sign in again to join the chat.');
          onRequireAuth('login');
        } else if (err.status === 422) {
          setSendError('That message was blocked by moderation. Keep it respectful — abuse in any language is removed.');
        } else if (err.status === 429) {
          setNow(Date.now());
          setCooldownUntil(Date.now() + 10_000);
          setSendError('Slow down — maximum 5 messages every 10 seconds.');
        } else if (err.code === 'NETWORK' || err.code === 'TIMEOUT') {
          setSendError('Message not sent — you appear to be offline. It will be here when you reconnect.');
        } else {
          setSendError(err.message);
        }
      } else {
        setSendError('Message not sent. Please try again.');
      }
    } finally {
      setSending(false);
    }
  };

  const offline = connection === 'offline';
  const inputDisabled = !user || sending || cooldown > 0 || offline;

  return (
    <section className="card card-pad" aria-labelledby="chat-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-400/10 text-sky-300">
            <MessageCircle className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 id="chat-heading" className="font-display text-2xl font-bold leading-none tracking-wide text-white">
              Fan chat
            </h2>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-white/45">
              <ShieldCheck className="h-3 w-3 text-lime-400/80" aria-hidden="true" />
              Live room · AI moderated
            </p>
          </div>
        </div>
        <span className="chip">
          {messages.length > 0 ? `${messages.length} message${messages.length === 1 ? '' : 's'}` : 'Open room'}
        </span>
      </div>

      <div
        ref={listRef}
        onScroll={onScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Fan chat messages"
        className="mt-4 h-[330px] overflow-y-auto rounded-xl border border-white/[0.07] bg-pitch-950/45 p-3 scroll-thin"
        tabIndex={0}
      >
        {error ? (
          <div className="flex h-full flex-col items-center justify-center text-center" role="alert">
            <AlertCircle className="h-5 w-5 text-red-300" aria-hidden="true" />
            <p className="mt-2 text-xs font-medium text-red-200">{error}</p>
            <button type="button" onClick={onReload} className="btn btn-secondary mt-3 h-8 text-xs">
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              Reload chat
            </button>
          </div>
        ) : !loaded ? (
          <div className="space-y-3" aria-label="Loading fan chat" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-start gap-2.5">
                <div className="skeleton h-8 w-8 shrink-0 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <div className="skeleton h-3 w-24" />
                  <div className="skeleton h-3.5 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.04] text-white/35">
              <MessageCircle className="h-[18px] w-[18px]" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-bold text-white/75">The stands are quiet</p>
            <p className="mt-1 text-xs leading-relaxed text-white/40">
              Be the first voice in the room. Score updates land here the moment they&apos;re posted.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {messages.map((message) => {
              const mine = user?.id === message.user.id;
              return (
                <li key={message.id} className="flex items-start gap-2.5">
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold ${avatarStyle(message.user.name)}`}
                    aria-hidden="true"
                  >
                    {initials(message.user.name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className={`text-xs font-bold ${mine ? 'text-lime-300' : 'text-white/80'}`}>
                        {mine ? 'You' : message.user.name}
                      </span>
                      <span className="text-[10px] tabular-nums text-white/25">{timeLabel(message.createdAt)}</span>
                    </div>
                    <p
                      className={`mt-1 inline-block max-w-full break-words rounded-xl rounded-tl-sm px-3 py-2 text-[13px] leading-relaxed ${
                        mine
                          ? 'border border-lime-400/15 bg-lime-400/[0.08] text-white/90'
                          : 'border border-white/[0.05] bg-white/[0.035] text-white/75'
                      }`}
                    >
                      {message.text}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {user ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-3">
          <div className="flex items-center gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Write a message to the fan chat
            </label>
            <input
              id="chat-input"
              type="text"
              className="field flex-1"
              placeholder={
                offline
                  ? 'Offline — reconnecting…'
                  : cooldown > 0
                    ? `Rate limit — try again in ${cooldown}s`
                    : 'Cheer, analyse, call the next ball…'
              }
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                if (sendError) setSendError(null);
              }}
              maxLength={280}
              disabled={inputDisabled}
              autoComplete="off"
              enterKeyHint="send"
              aria-describedby="chat-help"
              aria-invalid={Boolean(sendError)}
            />
            <button
              type="submit"
              className="btn btn-primary h-[42px] shrink-0 !px-4"
              disabled={inputDisabled || text.trim().length === 0}
              aria-label="Send chat message"
            >
              {sending ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-pitch-950/30 border-t-pitch-950" aria-hidden="true" />
              ) : cooldown > 0 ? (
                <span className="text-xs font-extrabold tabular-nums">{cooldown}s</span>
              ) : (
                <>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Send</span>
                </>
              )}
            </button>
          </div>
          {sendError ? (
            <p
              id="chat-error"
              className="mt-2 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-400/[0.07] px-3 py-2 text-xs font-medium text-red-200"
              role="alert"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {sendError}
            </p>
          ) : null}
          <div id="chat-help" className="mt-2 flex items-center justify-between text-[10px] text-white/30">
            <span>5 messages per 10 seconds · abuse blocked in English, Hindi &amp; Hinglish</span>
            <span className={`tabular-nums ${text.length > 260 ? 'text-amber-300' : ''}`}>{text.length}/280</span>
          </div>
        </form>
      ) : (
        <div className="mt-3 rounded-xl border border-white/[0.07] bg-pitch-950/45 p-3.5 text-center">
          <p className="text-xs text-white/50">Read along, then jump into the conversation.</p>
          <button
            type="button"
            onClick={() => onRequireAuth('login')}
            className="btn btn-secondary mt-2.5 h-9 w-full text-xs"
            disabled={!authReady}
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            Sign in to join the chat
          </button>
        </div>
      )}
    </section>
  );
}
