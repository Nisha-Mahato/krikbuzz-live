import { useEffect, useRef } from 'react';
import { ArrowRight, Sparkles, Trophy, X } from 'lucide-react';
import type { InningsSummary } from '../../shared/types';

interface InningsSummaryModalProps {
  summary: InningsSummary;
  onDismiss: () => void;
}

export function InningsSummaryModal({ summary, onDismiss }: InningsSummaryModalProps): JSX.Element {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dismissRef = useRef(onDismiss);

  useEffect(() => {
    dismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    buttonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') dismissRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [summary.loop, summary.innings]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="summary-title"
        aria-describedby="summary-desc"
        className="animate-rise relative w-full max-w-md overflow-hidden rounded-3xl border border-white/10 bg-pitch-850 shadow-2xl"
      >
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-44"
          style={{
            background:
              'radial-gradient(420px 170px at 15% 0%, rgba(168,230,63,0.22), transparent 70%), radial-gradient(300px 140px at 100% 10%, rgba(245,158,11,0.14), transparent 70%)'
          }}
          aria-hidden="true"
        />
        <div className="relative p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-lime-400/25 bg-lime-400/10 text-lime-300">
                <Trophy className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <p className="eyebrow">
                  Innings {summary.innings} complete · Loop {summary.loop}
                </p>
                <h2 id="summary-title" className="mt-1 font-display text-3xl font-extrabold leading-none tracking-wide text-white">
                  {summary.battingTeam} {summary.runs}/{summary.wickets}
                </h2>
                <p className="mt-1 text-xs text-white/45">{summary.overs} overs</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onDismiss}
              className="btn btn-ghost -mr-1 -mt-1 h-9 w-9 shrink-0 !px-0"
              aria-label="Close innings summary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <p id="summary-desc" className="mt-5 text-xs font-bold uppercase tracking-[0.16em] text-white/40">
            Three things that shaped the innings
          </p>
          <ol className="mt-3 space-y-2.5">
            {summary.highlights.map((highlight, index) => (
              <li key={`${index}-${highlight}`} className="flex items-start gap-3 rounded-xl border border-white/[0.06] bg-pitch-950/45 px-3.5 py-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-lime-400/15 font-display text-sm font-extrabold text-lime-300">
                  {index + 1}
                </span>
                <p className="text-[13px] leading-relaxed text-white/80">{highlight}</p>
              </li>
            ))}
          </ol>

          <div className="mt-4 flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/35">
              <Sparkles className="h-3 w-3 text-lime-400/80" aria-hidden="true" />
              {summary.source === 'ai' ? 'AI summary · grounded in this innings' : 'Summary · computed from this innings'}
            </span>
            <button ref={buttonRef} type="button" onClick={onDismiss} className="btn btn-primary h-9 !px-3.5 text-xs">
              Back to the match
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
