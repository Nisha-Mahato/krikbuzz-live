import { AlertCircle, Crown, Medal, RefreshCw, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '../../shared/types';

interface LeaderboardPanelProps {
  leaderboard: LeaderboardEntry[];
  error: string | null;
  currentUserId?: number | null;
  onRetry: () => void;
}

function rankStyle(rank: number): string {
  if (rank === 1) return 'border-amber-300/40 bg-amber-400/15 text-amber-200';
  if (rank === 2) return 'border-slate-300/25 bg-slate-300/10 text-slate-200';
  if (rank === 3) return 'border-orange-400/25 bg-orange-400/10 text-orange-300';
  return 'border-white/[0.07] bg-white/[0.03] text-white/45';
}

export function LeaderboardPanel({
  leaderboard,
  error,
  currentUserId,
  onRetry
}: LeaderboardPanelProps): JSX.Element {
  const top = leaderboard[0] ?? null;

  return (
    <section className="card card-pad" aria-labelledby="leaderboard-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-300/25 bg-amber-300/10 text-amber-200">
            <Trophy className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 id="leaderboard-heading" className="font-display text-2xl font-bold leading-none tracking-wide text-white">
              Predictors&apos; board
            </h2>
            <p className="mt-1 text-xs text-white/45">Every completed over reshuffles the race.</p>
          </div>
        </div>
        <span className="chip">
          <span className="h-1.5 w-1.5 rounded-full bg-lime-400" aria-hidden="true" />
          Live
        </span>
      </div>

      {top ? (
        <div className="mt-4 flex items-center gap-3 rounded-xl border border-amber-300/15 bg-gradient-to-r from-amber-400/[0.09] to-transparent px-3.5 py-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-300/15 text-amber-200">
            <Crown className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-amber-200/70">Top predictor</p>
            <p className="truncate text-sm font-extrabold text-white">{top.name}</p>
          </div>
          <div className="text-right">
            <p className="font-display text-3xl font-extrabold leading-none text-amber-200">{top.points}</p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-white/35">points</p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="mt-4 rounded-xl border border-red-400/20 bg-red-400/[0.07] px-3.5 py-3" role="alert">
          <p className="flex items-center gap-2 text-xs font-medium text-red-200">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {error}
          </p>
          <button type="button" onClick={onRetry} className="btn btn-secondary mt-2 h-8 text-xs">
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Try again
          </button>
        </div>
      ) : leaderboard.length === 0 ? (
        <div className="mt-4 flex flex-col items-center rounded-xl border border-dashed border-white/10 bg-pitch-950/40 px-5 py-7 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.04] text-white/35">
            <Medal className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="mt-3 text-sm font-bold text-white/75">No points on the board yet</p>
          <p className="mt-1 max-w-[240px] text-xs leading-relaxed text-white/40">
            Call the next over. When it ends, the first names land here — exact buckets earn 10, neighbours 3.
          </p>
        </div>
      ) : (
        <ol className="mt-3 max-h-[320px] space-y-1.5 overflow-y-auto pr-1 scroll-thin" aria-label="Prediction leaderboard">
          {leaderboard.map((entry) => {
            const isMe = currentUserId === entry.userId;
            return (
              <li
                key={entry.userId}
                className={`flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition ${
                  isMe
                    ? 'border-lime-400/30 bg-lime-400/[0.07]'
                    : 'border-white/[0.04] bg-white/[0.015] hover:border-white/[0.08]'
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-display text-sm font-extrabold ${rankStyle(entry.rank)}`}
                >
                  {entry.rank}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate text-sm font-bold text-white/90">
                    <span className="truncate">{entry.name}</span>
                    {isMe ? (
                      <span className="shrink-0 rounded bg-lime-400/15 px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider text-lime-300">
                        You
                      </span>
                    ) : null}
                  </p>
                  <p className="text-[10px] font-medium text-white/35">
                    {entry.exactHits} exact · {entry.adjacentHits} adjacent · {entry.scoredPredictions} over
                    {entry.scoredPredictions === 1 ? '' : 's'}
                  </p>
                </div>
                <span className="shrink-0 font-display text-xl font-extrabold tabular-nums text-white">
                  {entry.points}
                  <span className="ml-1 text-[9px] font-bold uppercase tracking-wider text-white/30">pts</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
