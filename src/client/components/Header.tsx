import { LogIn, LogOut, Radio, UserPlus, Wifi, WifiOff } from 'lucide-react';
import type { ConnectionState } from '../hooks/useMatchStream';
import type { PublicUser } from '../../shared/types';
import { WicketAlertsButton } from './WicketAlertsButton';

interface HeaderProps {
  user: PublicUser | null;
  token: string | null;
  authReady: boolean;
  connection: ConnectionState;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onLogout: () => void;
}

const CONNECTION_META: Record<ConnectionState, { label: string; className: string; dot: string }> = {
  live: { label: 'Live', className: 'border-lime-400/25 bg-lime-400/10 text-lime-300', dot: 'bg-lime-400' },
  connecting: { label: 'Connecting', className: 'border-sky-400/25 bg-sky-400/10 text-sky-300', dot: 'bg-sky-400' },
  reconnecting: {
    label: 'Reconnecting',
    className: 'border-amber-400/25 bg-amber-400/10 text-amber-300',
    dot: 'bg-amber-400'
  },
  offline: { label: 'Offline', className: 'border-red-400/25 bg-red-400/10 text-red-300', dot: 'bg-red-400' }
};

function LogoMark(): JSX.Element {
  return (
    <span className="relative flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl bg-lime-400 text-pitch-950 shadow-glow">
      <svg viewBox="0 0 36 36" className="h-9 w-9" aria-hidden="true">
        <circle cx="18" cy="18" r="10.5" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M18 7.5c-2.4 3.2-2.4 17.8 0 21M18 7.5c2.4 3.2 2.4 17.8 0 21" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="1.6 2.2" />
        <path d="M8.2 14.5c4 2.2 15.6 2.2 19.6 0M8.2 21.5c4-2.2 15.6-2.2 19.6 0" fill="none" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="26.5" cy="9.5" r="2.2" fill="#07120f" />
        <path d="M29.5 6.5c1.6 1.6 1.6 4.4 0 6M32 4c3.1 3.1 3.1 8.6 0 11.7" fill="none" stroke="#a8e63f" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function Header({ user, token, authReady, connection, onOpenAuth, onLogout }: HeaderProps): JSX.Element {
  const meta = CONNECTION_META[connection];
  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-pitch-950/85 backdrop-blur-xl">
      <div className="mx-auto flex h-[58px] max-w-7xl items-center justify-between gap-3 px-4">
        <a href="/" className="flex min-w-0 items-center gap-2.5 rounded-lg" aria-label="Krikbuzz Live home">
          <LogoMark />
          <span className="flex flex-col leading-none">
            <span className="font-display text-[23px] font-extrabold uppercase leading-none tracking-[0.04em]">
              Krik<span className="text-lime-400">buzz</span>
            </span>
            <span className="mt-1 hidden text-[9px] font-bold uppercase tracking-[0.24em] text-white/40 sm:block">
              Live match centre
            </span>
          </span>
        </a>

        <div className="hidden min-w-0 items-center gap-2 text-xs text-white/45 lg:flex">
          <Radio className="h-3.5 w-3.5 text-lime-400" aria-hidden="true" />
          Every ball. Every fan. One screen.
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${meta.className}`}
            role="status"
            aria-live="polite"
            aria-label={`Connection status: ${meta.label}`}
          >
            {connection === 'offline' ? (
              <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : connection === 'live' ? (
              <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <span className={`h-2 w-2 animate-soft-pulse rounded-full ${meta.dot}`} aria-hidden="true" />
            )}
            <span>{meta.label}</span>
          </span>

          <WicketAlertsButton token={token} user={user} authReady={authReady} onRequireAuth={onOpenAuth} />

          {user ? (
            <div className="flex items-center gap-1.5">
              <span className="hidden items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-1 pr-3 sm:flex">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-lime-400/15 text-xs font-extrabold text-lime-300">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-[110px] truncate text-xs font-bold text-white/85">{user.name}</span>
                {user.role === 'admin' ? (
                  <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-amber-300">
                    Admin
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={onLogout}
                className="btn btn-ghost h-9 w-9 !px-0"
                aria-label={`Sign out ${user.name}`}
                title="Sign out"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onOpenAuth('login')}
                className="btn btn-ghost h-9 !px-2.5 text-xs sm:!px-3"
                disabled={!authReady}
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                Sign in
              </button>
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="btn btn-primary hidden h-9 !px-3 text-xs sm:inline-flex"
                disabled={!authReady}
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                Join free
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
