import { useState } from 'react';
import { Activity, ChevronDown, Sparkles } from 'lucide-react';
import type { ConnectionState, DisplayBall } from '../hooks/useMatchStream';

interface BallFeedProps {
  balls: DisplayBall[];
  loading: boolean;
  connection: ConnectionState;
}

function titleFor(ball: DisplayBall): string {
  if (ball.isWicket) {
    const how = ball.wicketType === 'caught' ? 'caught' : ball.wicketType === 'lbw' ? 'lbw' : 'bowled';
    return `Wicket! ${ball.dismissed ?? ball.batter} ${how} b ${ball.bowler}`;
  }
  if (ball.extraType === 'wd') return ball.runs > 1 ? `Wide · ${ball.runs} runs` : 'Wide';
  if (ball.extraType === 'nb') {
    return ball.batRuns > 0
      ? `No-ball · ${ball.batRuns} off the bat, ${ball.runs} in total`
      : 'No-ball · 1 extra';
  }
  if (ball.runs === 6) return 'Six!';
  if (ball.runs === 4) return 'Four!';
  if (ball.runs === 0) return 'Dot ball';
  return `${ball.runs} run${ball.runs === 1 ? '' : 's'}`;
}

function badgeFor(ball: DisplayBall): { label: string; className: string } {
  if (ball.isWicket) return { label: 'W', className: 'bg-red-500 text-white border-red-400/60' };
  if (ball.extraType === 'wd') return { label: 'wd', className: 'bg-amber-400/15 text-amber-300 border-amber-400/30' };
  if (ball.extraType === 'nb') return { label: 'nb', className: 'bg-amber-400/15 text-amber-300 border-amber-400/30' };
  if (ball.runs === 6) return { label: '6', className: 'bg-lime-400 text-pitch-950 border-lime-300' };
  if (ball.runs === 4) return { label: '4', className: 'bg-sky-400/20 text-sky-300 border-sky-400/30' };
  if (ball.runs === 0) return { label: '0', className: 'bg-white/[0.05] text-white/55 border-white/10' };
  return { label: String(ball.runs), className: 'bg-white/[0.08] text-white/85 border-white/15' };
}

function timeLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function FeedSkeleton(): JSX.Element {
  return (
    <div className="space-y-2.5" aria-label="Loading ball-by-ball feed" aria-busy="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-start gap-3 rounded-xl border border-white/[0.05] bg-white/[0.02] p-3.5">
          <div className="skeleton h-10 w-10 rounded-full" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-4 w-2/5" />
            <div className="skeleton h-3 w-1/3" />
            <div className="skeleton h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function BallFeed({ balls, loading, connection }: BallFeedProps): JSX.Element {
  const [visible, setVisible] = useState(10);
  const newestFirst = [...balls].reverse();
  const shown = newestFirst.slice(0, visible);
  const hasMore = newestFirst.length > shown.length;
  const now = Date.now();

  return (
    <section className="card card-pad" aria-labelledby="feed-heading">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow">
            <Activity className="h-3.5 w-3.5 text-lime-400" aria-hidden="true" />
            Ball by ball
          </p>
          <h2 id="feed-heading" className="mt-1 font-display text-2xl font-bold leading-none tracking-wide text-white">
            Match feed
          </h2>
        </div>
        <div className="text-right">
          {connection === 'live' ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-lime-300">
              <span className="h-1.5 w-1.5 animate-soft-pulse rounded-full bg-lime-400" aria-hidden="true" />
              Live
            </span>
          ) : (
            <span className="text-[11px] font-bold uppercase tracking-wider text-white/35">Paused</span>
          )}
          <p className="mt-0.5 text-[11px] text-white/35">
            {balls.length > 0 ? `${balls.length} recent deliver${balls.length === 1 ? 'y' : 'ies'}` : 'Awaiting first ball'}
          </p>
        </div>
      </div>

      <div className="mt-4">
        {loading && balls.length === 0 ? (
          <FeedSkeleton />
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-pitch-950/40 px-6 py-10 text-center">
            <div className="relative flex h-14 w-14 items-center justify-center rounded-full bg-lime-400 shadow-glow" aria-hidden="true">
              <span className="absolute inset-y-1 left-1/2 w-[2px] -translate-x-1/2 rounded-full bg-pitch-900/70" />
              <span className="absolute inset-y-2 left-[18px] w-[2px] rotate-[14deg] rounded-full bg-pitch-900/40" />
              <span className="absolute inset-y-2 right-[18px] w-[2px] -rotate-[14deg] rounded-full bg-pitch-900/40" />
            </div>
            <h3 className="mt-4 font-display text-xl font-bold tracking-wide text-white">The first ball is on its way</h3>
            <p className="mt-1 max-w-xs text-sm text-white/45">
              Every delivery lands here the instant it is bowled, with a one-line read of what happened.
            </p>
          </div>
        ) : (
          <ol className="space-y-2.5" aria-label="Deliveries, newest first">
            {shown.map((ball) => {
              const badge = badgeFor(ball);
              const recent = now - Date.parse(ball.createdAt) < 12000;
              return (
                <li
                  key={ball.seq}
                  className={`animate-ball-in rounded-xl border p-3.5 transition ${
                    ball.isWicket
                      ? 'border-red-400/20 bg-red-400/[0.045]'
                      : ball.runs === 6
                        ? 'border-lime-400/20 bg-lime-400/[0.035]'
                        : ball.runs === 4
                          ? 'border-sky-400/15 bg-sky-400/[0.025]'
                          : 'border-white/[0.05] bg-white/[0.02]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex w-10 shrink-0 flex-col items-center">
                      <span
                        className={`flex h-10 w-10 items-center justify-center rounded-full border font-display text-base font-extrabold leading-none ${badge.className}`}
                        aria-hidden="true"
                      >
                        {badge.label}
                      </span>
                      <span className="mt-1 font-display text-[11px] font-bold tabular-nums text-white/35">
                        {ball.over}.{ball.ballInOver}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                        <p
                          className={`text-sm font-extrabold ${
                            ball.isWicket ? 'text-red-200' : ball.runs >= 4 ? 'text-white' : 'text-white/90'
                          }`}
                        >
                          {titleFor(ball)}
                        </p>
                        <span className="text-[10px] tabular-nums text-white/25">{timeLabel(ball.createdAt)}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] font-medium text-white/40">
                        {ball.batter} <span className="text-white/20">vs</span> {ball.bowler}
                        {ball.extraType ? ` · ${ball.runs} run${ball.runs === 1 ? '' : 's'} off the delivery` : ''}
                        {ball.isWicket ? ` · ${ball.dismissed ?? ball.batter} out` : ''}
                      </p>

                      {ball.commentary ? (
                        <div className="mt-2.5 flex items-start gap-2 border-l-2 border-lime-400/25 pl-2.5">
                          <p className="text-[13px] leading-relaxed text-white/65">{ball.commentary}</p>
                          {ball.commentarySource === 'ai' ? (
                            <span
                              className="mt-0.5 inline-flex shrink-0 items-center gap-0.5 rounded bg-lime-400/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-lime-300/90"
                              title="Commentary phrased by AI from this ball's data"
                            >
                              <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                              AI
                            </span>
                          ) : null}
                        </div>
                      ) : recent ? (
                        <div className="mt-2.5 space-y-1.5" aria-label="Commentary loading">
                          <div className="skeleton h-3 w-4/5" />
                          <span className="sr-only">Commentary loading</span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {hasMore ? (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            onClick={() => setVisible((v) => Math.min(v + 10, newestFirst.length))}
            className="btn btn-secondary h-9 text-xs"
          >
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            Show earlier deliveries ({newestFirst.length - shown.length} more)
          </button>
        </div>
      ) : null}
    </section>
  );
}
