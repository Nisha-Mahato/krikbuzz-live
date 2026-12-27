import { FormEvent, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, Lock, LogIn, Target } from 'lucide-react';
import { ApiError } from '../api';
import type { Bucket, OpenPrediction, PredictionRow, PublicUser, Scorecard } from '../../shared/types';

interface PredictionPanelProps {
  openPrediction: OpenPrediction | null;
  scorecard: Scorecard | null;
  myPredictions: PredictionRow[];
  user: PublicUser | null;
  authReady: boolean;
  onSubmit: (bucket: Bucket) => Promise<PredictionRow>;
  onReconcileError: (err: unknown) => void;
  onRequireAuth: (mode: 'login' | 'signup') => void;
}

const OPTIONS: { bucket: Bucket; hint: string }[] = [
  { bucket: '0-5', hint: 'Tight over' },
  { bucket: '6-10', hint: 'Steady' },
  { bucket: '11+', hint: 'Big over' }
];

function pointsClass(score: number): string {
  if (score === 10) return 'bg-lime-400/15 text-lime-300 border-lime-400/25';
  if (score === 3) return 'bg-sky-400/15 text-sky-300 border-sky-400/25';
  return 'bg-white/[0.05] text-white/45 border-white/10';
}

export function PredictionPanel({
  openPrediction,
  scorecard,
  myPredictions,
  user,
  authReady,
  onSubmit,
  onReconcileError,
  onRequireAuth
}: PredictionPanelProps): JSX.Element {
  const [selected, setSelected] = useState<Bucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justLocked, setJustLocked] = useState(false);

  const key = openPrediction ? `${openPrediction.loop}:${openPrediction.innings}:${openPrediction.over}` : 'none';
  const existing = useMemo(
    () =>
      openPrediction
        ? myPredictions.find(
            (p) =>
              p.loop === openPrediction.loop && p.innings === openPrediction.innings && p.over === openPrediction.over
          ) ?? null
        : null,
    [myPredictions, openPrediction]
  );

  useEffect(() => {
    setSelected(null);
    setError(null);
    setJustLocked(false);
  }, [key]);

  const loop = openPrediction?.loop ?? scorecard?.loop ?? 1;
  const picks = useMemo(
    () =>
      myPredictions
        .filter((p) => p.loop === loop)
        .sort((a, b) => b.innings - a.innings || b.over - a.over)
        .slice(0, 4),
    [myPredictions, loop]
  );

  const effectiveBucket = existing?.bucket ?? selected;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!openPrediction) return;
    if (!user) {
      onRequireAuth('login');
      return;
    }
    if (!selected || existing || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(selected);
      setJustLocked(true);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setError('Your session has expired. Sign in again to keep predicting.');
          onRequireAuth('login');
        } else if (err.status === 409) {
          onReconcileError(err);
          setError(err.message);
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not save your prediction. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="card card-pad" aria-labelledby="predict-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-400/10 text-amber-300">
            <Target className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <h2 id="predict-heading" className="font-display text-2xl font-bold leading-none tracking-wide text-white">
              Call the next over
            </h2>
            <p className="mt-1 text-xs text-white/45">
              {openPrediction
                ? `Open now · Innings ${openPrediction.innings} · Over ${openPrediction.over}`
                : 'No window open right now'}
            </p>
          </div>
        </div>
        <span className="chip border-amber-400/20 bg-amber-400/[0.08] text-amber-200">
          {picks.length > 0 ? `${picks.length} pick${picks.length === 1 ? '' : 's'} this loop` : 'New loop'}
        </span>
      </div>

      {openPrediction ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4">
          <div className="flex items-center justify-between gap-2 rounded-t-xl border border-b-0 border-white/[0.07] bg-pitch-950/50 px-3.5 py-2.5">
            <p className="text-xs font-bold text-white/80">
              How many runs will {scorecard?.battingTeam.short ?? 'the batting side'} score in Over {openPrediction.over}?
            </p>
            <span className="hidden shrink-0 text-[10px] font-bold uppercase tracking-wider text-white/35 sm:inline">
              Locks at first ball
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-b-xl border border-white/[0.07] bg-pitch-950/30 p-2.5">
            {OPTIONS.map((option) => {
              const isSelected = effectiveBucket === option.bucket;
              const locked = Boolean(existing) || submitting;
              return (
                <button
                  key={option.bucket}
                  type="button"
                  onClick={() => {
                    if (locked) return;
                    setSelected(option.bucket);
                    setError(null);
                  }}
                  disabled={locked}
                  aria-pressed={isSelected}
                  aria-label={`Predict ${option.bucket} runs for over ${openPrediction.over}${isSelected ? ', selected' : ''}`}
                  className={`group relative flex flex-col items-center rounded-xl border px-2 py-3 transition ${
                    isSelected
                      ? 'border-lime-400/60 bg-lime-400/[0.12] shadow-[0_0_24px_-12px_rgba(168,230,63,0.9)]'
                      : 'border-white/[0.08] bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.05]'
                  } ${locked && !isSelected ? 'opacity-45' : ''} disabled:cursor-default`}
                >
                  {isSelected ? (
                    <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-lime-400 text-pitch-950">
                      <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                    </span>
                  ) : null}
                  <span
                    className={`font-display text-[30px] font-extrabold leading-none ${
                      isSelected ? 'text-lime-300' : 'text-white/90'
                    }`}
                  >
                    {option.bucket}
                  </span>
                  <span className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-white/40">
                    {option.hint}
                  </span>
                  <span className="mt-0.5 text-[9px] font-bold uppercase tracking-wider text-white/30">runs</span>
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 min-h-[20px] text-xs">
            {existing ? (
              <p className="flex items-center gap-1.5 font-semibold text-lime-300">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Locked in: {existing.bucket}. {existing.score !== null ? `Scored ${existing.score} pts.` : 'Points land when the over ends.'}
              </p>
            ) : selected ? (
              <p className="text-white/50">
                10 pts if Over {openPrediction.over} lands in <span className="font-bold text-white/80">{selected}</span>
                ; 3 pts if it lands one bucket away.
              </p>
            ) : (
              <p className="text-white/40">Pick a runs range before the first ball of Over {openPrediction.over}.</p>
            )}
          </div>

          {error ? (
            <p
              className="mt-2.5 flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-400/[0.07] px-3 py-2 text-xs font-medium text-red-200"
              role="alert"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {error}
            </p>
          ) : null}

          {!existing ? (
            <button
              type="submit"
              className="btn btn-primary mt-3 h-11 w-full"
              disabled={!selected || submitting || !authReady}
            >
              {submitting ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-pitch-950/30 border-t-pitch-950" aria-hidden="true" />
                  Locking it in…
                </>
              ) : user ? (
                <>
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  Lock my pick for Over {openPrediction.over}
                </>
              ) : (
                <>
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Sign in to lock it in
                </>
              )}
            </button>
          ) : (
            <div className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-lime-400/15 bg-lime-400/[0.06] px-3 py-2.5 text-xs font-bold text-lime-200">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              {justLocked ? 'Pick locked. Good luck!' : 'Prediction locked for this over.'}
            </div>
          )}
        </form>
      ) : (
        <div className="mt-4 rounded-xl border border-dashed border-white/10 bg-pitch-950/40 px-4 py-5 text-center">
          <Lock className="mx-auto h-5 w-5 text-white/30" aria-hidden="true" />
          <p className="mt-2 text-sm font-bold text-white/75">Prediction window is closed</p>
          <p className="mt-1 text-xs text-white/40">
            The final over is under way. Picks for the next innings open as soon as it ends.
          </p>
        </div>
      )}

      <div className="mt-4 border-t border-white/[0.06] pt-3.5">
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/35">Your picks this loop</p>
          <p className="text-[10px] font-medium text-white/30">One per over</p>
        </div>
        {picks.length === 0 ? (
          <p className="mt-2 text-xs text-white/40">No picks yet. Back your read of the next over.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {picks.map((pick) => (
              <li
                key={pick.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-1.5 text-xs"
              >
                <span className="text-white/50">
                  Innings {pick.innings} · Over {pick.over}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-display text-sm font-bold text-white/85">{pick.bucket}</span>
                  {pick.score === null ? (
                    <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/40">
                      Pending
                    </span>
                  ) : (
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold ${pointsClass(pick.score)}`}
                    >
                      +{pick.score} pts
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-white/35">
          <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-lime-400/10 text-[9px] font-extrabold text-lime-300">
            10
          </span>
          exact bucket
          <span className="text-white/15">·</span>
          <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-sky-400/10 text-[9px] font-extrabold text-sky-300">
            3
          </span>
          adjacent bucket
        </p>
      </div>
    </section>
  );
}
