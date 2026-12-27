import { CheckCircle2, RefreshCw, WifiOff } from 'lucide-react';
import type { ConnectionState } from '../hooks/useMatchStream';

interface ConnectionBannerProps {
  connection: ConnectionState;
  catchup: number | null;
  usingSnapshot: boolean;
  snapshotAt: string | null;
}

function savedTime(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ConnectionBanner({ connection, catchup, usingSnapshot, snapshotAt }: ConnectionBannerProps): JSX.Element | null {
  if (connection === 'live' && catchup !== null) {
    return (
      <div
        className="mb-3 flex items-center gap-2 rounded-xl border border-lime-400/20 bg-lime-400/[0.08] px-3.5 py-2.5 text-xs font-semibold text-lime-200"
        role="status"
        aria-live="polite"
      >
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        Back live — caught up on {catchup} missed ball{catchup === 1 ? '' : 's'}, in order.
      </div>
    );
  }

  if (connection === 'live') return null;

  if (connection === 'offline') {
    const at = savedTime(snapshotAt);
    return (
      <div
        className="mb-3 flex items-start gap-2.5 rounded-xl border border-red-400/20 bg-red-400/[0.08] px-3.5 py-2.5 text-xs font-semibold text-red-100"
        role="status"
        aria-live="polite"
      >
        <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          You&apos;re offline.{' '}
          {usingSnapshot || at
            ? `Showing the last saved scorecard${at ? ` from ${at}` : ''}. I'll reconnect automatically.`
            : "The scorecard will reload as soon as you're back."}
        </span>
      </div>
    );
  }

  if (connection === 'reconnecting') {
    return (
      <div
        className="mb-3 flex items-center gap-2.5 rounded-xl border border-amber-400/20 bg-amber-400/[0.08] px-3.5 py-2.5 text-xs font-semibold text-amber-100"
        role="status"
        aria-live="polite"
      >
        <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
        {usingSnapshot
          ? 'Live feed unreachable. Showing the last saved scorecard and retrying.'
          : "Connection dropped. Reconnecting — you won't miss a ball."}
      </div>
    );
  }

  return (
    <div
      className="mb-3 flex items-center gap-2.5 rounded-xl border border-sky-400/20 bg-sky-400/[0.08] px-3.5 py-2.5 text-xs font-semibold text-sky-100"
      role="status"
      aria-live="polite"
    >
      <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
      Tuning in to the live feed…
    </div>
  );
}
