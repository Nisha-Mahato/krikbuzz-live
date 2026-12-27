import { FormEvent, useEffect, useRef, useState } from 'react';
import { AlertCircle, Eye, EyeOff, Lock, Mail, ShieldCheck, User, X } from 'lucide-react';
import { ApiError } from '../api';
import type { PublicUser } from '../../shared/types';

interface AuthModalProps {
  open: boolean;
  initialMode: 'login' | 'signup';
  onClose: () => void;
  onLogin: (email: string, password: string) => Promise<PublicUser>;
  onSignup: (name: string, email: string, password: string) => Promise<PublicUser>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthModal({ open, initialMode, onClose, onLogin, onSignup }: AuthModalProps): JSX.Element | null {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    submittingRef.current = submitting;
  }, [submitting]);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setPassword('');
    setError(null);
    setShowPassword(false);
    const previous = document.activeElement as HTMLElement | null;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => {
      firstFieldRef.current?.focus();
    }, 40);

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !submittingRef.current) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = originalOverflow;
      previous?.focus?.();
    };
  }, [open, initialMode, onClose]);

  if (!open) return null;

  const switchMode = (next: 'login' | 'signup'): void => {
    if (next === mode) return;
    setMode(next);
    setError(null);
    setPassword('');
    window.setTimeout(() => firstFieldRef.current?.focus(), 30);
  };

  const validate = (): string | null => {
    if (mode === 'signup' && name.trim().length < 2) return 'Please enter your name (at least 2 characters).';
    if (!EMAIL_RE.test(email.trim())) return 'Enter a valid email address.';
    if (password.length < 8) return 'Password must be at least 8 characters.';
    if (mode === 'signup' && name.trim().length > 50) return 'Name must be at most 50 characters.';
    return null;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    const localError = validate();
    if (localError) {
      setError(localError);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'login') {
        await onLogin(email.trim(), password);
      } else {
        await onSignup(name.trim(), email.trim(), password);
      }
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Something went wrong. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        aria-describedby="auth-description"
        className="animate-rise relative max-h-[94vh] w-full overflow-y-auto rounded-t-3xl border border-white/10 bg-pitch-850 shadow-2xl scroll-thin sm:max-w-md sm:rounded-3xl"
      >
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-40 opacity-70"
          style={{ background: 'radial-gradient(400px 140px at 20% 0%, rgba(168,230,63,0.18), transparent 70%)' }}
          aria-hidden="true"
        />
        <div className="relative p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="eyebrow">
                <ShieldCheck className="h-3.5 w-3.5 text-lime-400" aria-hidden="true" />
                Krikbuzz account
              </p>
              <h2 id="auth-title" className="mt-1 font-display text-3xl font-extrabold leading-none tracking-wide text-white">
                {mode === 'login' ? 'Welcome back to the stands' : 'Join the stands'}
              </h2>
              <p id="auth-description" className="mt-2 text-xs leading-relaxed text-white/45">
                {mode === 'login'
                  ? 'Sign in to call the next over and join the match chat.'
                  : 'Create a fan account to predict overs, chat live and climb the leaderboard.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="btn btn-ghost -mr-1 -mt-1 h-9 w-9 shrink-0 !px-0"
              aria-label="Close sign in dialog"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl border border-white/[0.07] bg-pitch-950/60 p-1" role="tablist" aria-label="Account action">
            <button
              type="button"
              role="tab"
              id="auth-tab-login"
              aria-selected={mode === 'login'}
              aria-controls="auth-form"
              onClick={() => switchMode('login')}
              className={`rounded-lg px-3 py-2 text-xs font-bold transition ${
                mode === 'login' ? 'bg-lime-400 text-pitch-950 shadow-glow' : 'text-white/55 hover:text-white'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              id="auth-tab-signup"
              aria-selected={mode === 'signup'}
              aria-controls="auth-form"
              onClick={() => switchMode('signup')}
              className={`rounded-lg px-3 py-2 text-xs font-bold transition ${
                mode === 'signup' ? 'bg-lime-400 text-pitch-950 shadow-glow' : 'text-white/55 hover:text-white'
              }`}
            >
              Create account
            </button>
          </div>

          <form id="auth-form" onSubmit={(e) => void handleSubmit(e)} noValidate className="mt-4 space-y-3.5" role="tabpanel" aria-labelledby={mode === 'login' ? 'auth-tab-login' : 'auth-tab-signup'}>
            {mode === 'signup' ? (
              <div>
                <label htmlFor="auth-name" className="mb-1.5 block text-xs font-bold text-white/65">
                  Your name
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" aria-hidden="true" />
                  <input
                    ref={mode === 'signup' ? firstFieldRef : undefined}
                    id="auth-name"
                    name="name"
                    type="text"
                    className="field !pl-9"
                    placeholder="e.g. Ananya Sharma"
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                      if (error) setError(null);
                    }}
                    autoComplete="name"
                    maxLength={50}
                    disabled={submitting}
                    aria-invalid={Boolean(error)}
                    required
                  />
                </div>
              </div>
            ) : null}

            <div>
              <label htmlFor="auth-email" className="mb-1.5 block text-xs font-bold text-white/65">
                Email
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" aria-hidden="true" />
                <input
                  ref={mode === 'login' ? firstFieldRef : undefined}
                  id="auth-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  className="field !pl-9"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (error) setError(null);
                  }}
                  autoComplete={mode === 'login' ? 'username' : 'email'}
                  maxLength={254}
                  disabled={submitting}
                  aria-invalid={Boolean(error)}
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="auth-password" className="mb-1.5 block text-xs font-bold text-white/65">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" aria-hidden="true" />
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  className="field !pl-9 !pr-11"
                  placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (error) setError(null);
                  }}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  maxLength={72}
                  minLength={8}
                  disabled={submitting}
                  aria-invalid={Boolean(error)}
                  aria-describedby={mode === 'signup' ? 'auth-password-help' : undefined}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-white/40 hover:bg-white/[0.06] hover:text-white/80"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  disabled={submitting}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                </button>
              </div>
              {mode === 'signup' ? (
                <p id="auth-password-help" className="mt-1.5 text-[11px] text-white/35">
                  8–72 characters. Passwords are stored as bcrypt hashes, never plain text.
                </p>
              ) : null}
            </div>

            {error ? (
              <p
                className="flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-400/[0.08] px-3 py-2.5 text-xs font-medium text-red-200"
                role="alert"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {error}
              </p>
            ) : null}

            <button type="submit" className="btn btn-primary h-11 w-full" disabled={submitting}>
              {submitting ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-pitch-950/30 border-t-pitch-950" aria-hidden="true" />
                  {mode === 'login' ? 'Signing in…' : 'Creating account…'}
                </>
              ) : mode === 'login' ? (
                'Sign in'
              ) : (
                'Create my fan account'
              )}
            </button>
          </form>

          <p className="mt-4 text-center text-[11px] leading-relaxed text-white/30">
            {mode === 'login' ? (
              <>
                New to Krikbuzz?{' '}
                <button type="button" className="font-bold text-lime-300/80 underline-offset-2 hover:underline" onClick={() => switchMode('signup')}>
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <button type="button" className="font-bold text-lime-300/80 underline-offset-2 hover:underline" onClick={() => switchMode('login')}>
                  Sign in
                </button>
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
