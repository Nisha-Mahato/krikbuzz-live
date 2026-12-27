import { CircleDot, Flame, Gauge, Radio, Trophy, Users } from 'lucide-react';
import type { ConnectionState } from '../hooks/useMatchStream';
import type { OverBall, Scorecard, TeamInfo } from '../../shared/types';

interface ScoreboardProps {
  scorecard: Scorecard | null;
  connection: ConnectionState;
  connectedClients: number;
  lastResult: { loop: number; result: string } | null;
}

function ballPillClass(ball: OverBall): string {
  if (ball.isWicket) return 'bg-red-500 text-white border-red-400/60 shadow-[0_0_18px_-6px_rgba(239,68,68,0.8)]';
  if (ball.extraType) return 'bg-amber-400/15 text-amber-300 border-amber-400/30';
  if (ball.runs === 6) return 'bg-lime-400 text-pitch-950 border-lime-300';
  if (ball.runs === 4) return 'bg-sky-400/20 text-sky-300 border-sky-400/30';
  if (ball.runs === 0) return 'bg-white/[0.04] text-white/55 border-white/10';
  return 'bg-white/[0.08] text-white/85 border-white/15';
}

function TeamBadge({ team }: { team: TeamInfo }): JSX.Element {
  return (
    <span
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border font-display text-lg font-extrabold tracking-wide"
      style={{ backgroundColor: `${team.primary}1f`, color: team.primary, borderColor: `${team.primary}45` }}
      aria-hidden="true"
    >
      {team.short}
    </span>
  );
}

function BattingRow({
  name,
  runs,
  balls,
  strikeRate,
  onStrike
}: {
  name: string;
  runs: number;
  balls: number;
  strikeRate: number;
  onStrike: boolean;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-white/85">
        <span className="truncate">{name}</span>
        {onStrike ? (
          <span className="text-lime-400" aria-label="on strike">
            *
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-baseline gap-1.5 font-display tabular-nums">
        <span className="text-base font-bold text-white">{runs}</span>
        <span className="text-[11px] text-white/45">
          ({balls}b · SR {strikeRate.toFixed(0)})
        </span>
      </span>
    </div>
  );
}

function ScoreboardSkeleton(): JSX.Element {
  return (
    <section className="card relative overflow-hidden" aria-label="Loading live score" aria-busy="true">
      <div className="card-pad space-y-5">
        <div className="flex justify-between gap-4">
          <div className="skeleton h-4 w-56" />
          <div className="skeleton h-4 w-24" />
        </div>
        <div className="flex items-center gap-4">
          <div className="skeleton h-11 w-11 rounded-2xl" />
          <div className="space-y-2">
            <div className="skeleton h-4 w-40" />
            <div className="skeleton h-3 w-28" />
          </div>
        </div>
        <div className="flex items-end gap-5">
          <div className="skeleton h-20 w-52" />
          <div className="space-y-2 pb-2">
            <div className="skeleton h-5 w-24" />
            <div className="skeleton h-4 w-32" />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="skeleton h-24 w-full" />
          <div className="skeleton h-24 w-full" />
        </div>
        <div className="skeleton h-10 w-full" />
      </div>
    </section>
  );
}

export function Scoreboard({ scorecard, connection, connectedClients, lastResult }: ScoreboardProps): JSX.Element {
  if (!scorecard) return <ScoreboardSkeleton />;

  const {
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    overs,
    runRate,
    extras,
    target,
    requiredRuns,
    requiredBalls,
    requiredRate,
    totalOvers,
    innings,
    loop,
    striker,
    nonStriker,
    bowler,
    thisOver,
    lastWicket,
    result
  } = scorecard;

  const chasing = innings === 2 && target !== null;
  const isLive = connection === 'live';

  return (
    <section className="space-y-2.5" aria-label="Live scoreboard">
      <div className="card relative overflow-hidden rounded-3xl border-white/[0.08]">
        {/* Decorative stadium arcs and floodlight glow */}
        <div className="pointer-events-none absolute inset-0 pitch-grid opacity-40" aria-hidden="true" />
        <div
          className="pointer-events-none absolute -right-24 -top-36 h-[440px] w-[440px] rounded-full opacity-[0.18]"
          style={{ background: `radial-gradient(circle, ${battingTeam.primary} 0%, transparent 65%)` }}
          aria-hidden="true"
        />
        <svg
          className="pointer-events-none absolute -right-28 -top-32 h-[430px] w-[430px] opacity-[0.13]"
          viewBox="0 0 400 400"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="200" cy="200" r="186" stroke="#ffffff" strokeWidth="1" />
          <circle cx="200" cy="200" r="138" stroke="#a8e63f" strokeWidth="1.2" strokeDasharray="3 7" />
          <circle cx="200" cy="200" r="86" stroke="#ffffff" strokeWidth="1" />
          <ellipse cx="200" cy="200" rx="52" ry="136" transform="rotate(32 200 200)" stroke="#a8e63f" strokeWidth="1.2" />
          <ellipse cx="200" cy="200" rx="136" ry="52" transform="rotate(32 200 200)" stroke="#ffffff" strokeWidth="1" />
          <circle cx="200" cy="200" r="5" fill="#a8e63f" />
        </svg>

        <div className="relative z-10 p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="eyebrow">
                <Radio className="h-3.5 w-3.5 text-lime-400" aria-hidden="true" />
                {isLive ? 'Live match centre' : connection === 'offline' ? 'Saved scorecard' : 'Syncing feed'}
              </p>
              <h1 className="mt-1 truncate font-display text-xl font-bold tracking-wide text-white sm:text-2xl">
                India <span className="text-white/30">vs</span> Australia
                <span className="ml-2 hidden text-base font-medium text-white/40 sm:inline">T20 Showcase</span>
              </h1>
              <p className="mt-0.5 text-xs text-white/40">Krikbuzz Arena, Bengaluru · 20 overs</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="chip border-lime-400/20 bg-lime-400/[0.08] text-lime-300">
                <CircleDot className="h-3 w-3" aria-hidden="true" />
                Loop {loop}
              </span>
              {connectedClients > 0 ? (
                <span className="chip">
                  <Users className="h-3 w-3" aria-hidden="true" />
                  {connectedClients} watching
                </span>
              ) : null}
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-3">
                <TeamBadge team={battingTeam} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-2xl font-bold uppercase leading-none tracking-wide text-white">
                      {battingTeam.name}
                    </span>
                    <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/55">
                      {innings === 1 ? '1st innings' : '2nd innings'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-white/45">
                    {chasing ? (
                      <>Chasing {target} against {bowlingTeam.name}</>
                    ) : (
                      <>Batting first against {bowlingTeam.name}</>
                    )}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-3">
                <div
                  key={`${scorecard.updatedAt}-${runs}-${wickets}`}
                  className="animate-rise font-display text-[68px] font-extrabold leading-[0.8] tracking-tight text-white text-shadow-glow sm:text-[86px]"
                  aria-hidden="true"
                >
                  {runs}
                  <span className="mx-0.5 text-white/25">/</span>
                  {wickets}
                </div>
                <div className="pb-1.5">
                  <div className="font-display text-[28px] font-bold leading-none text-white/85">
                    {overs}
                    <span className="ml-1.5 text-sm font-semibold text-white/35">/ {totalOvers} ov</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <span className="chip border-white/10 bg-white/[0.05] text-white/80">
                      <Gauge className="h-3 w-3 text-lime-400" aria-hidden="true" />
                      CRR {runRate.toFixed(2)}
                    </span>
                    <span className="chip">Extras {extras}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="w-full space-y-2 xl:max-w-[330px]">
              {chasing && requiredRuns !== null && requiredBalls !== null ? (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-400/20 bg-gradient-to-r from-amber-400/[0.12] to-lime-400/[0.06] px-3.5 py-3">
                  {requiredRuns > 0 ? (
                    <>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-amber-300/80">The chase</p>
                        <p className="mt-0.5 text-sm font-extrabold text-white">
                          Need {requiredRuns} from {requiredBalls} balls
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/40">Req. rate</p>
                        <p className="font-display text-2xl font-extrabold leading-none text-amber-300">
                          {requiredRate !== null ? requiredRate.toFixed(2) : '—'}
                        </p>
                      </div>
                    </>
                  ) : (
                    <p className="text-sm font-extrabold text-lime-300">Target reached — scores level or ahead.</p>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.03] px-3.5 py-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/40">Setting the target</p>
                    <p className="mt-0.5 text-sm font-bold text-white/85">First innings under way</p>
                  </div>
                  <Flame className="h-5 w-5 text-amber-400" aria-hidden="true" />
                </div>
              )}

              <div className="rounded-2xl border border-white/[0.07] bg-pitch-950/45 px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.14em] text-white/35">
                  <span>At the crease</span>
                  <span>R (B) · SR</span>
                </div>
                <div className="mt-1 divide-y divide-white/[0.05]">
                  {striker ? (
                    <BattingRow
                      name={striker.name}
                      runs={striker.runs}
                      balls={striker.balls}
                      strikeRate={striker.strikeRate}
                      onStrike
                    />
                  ) : null}
                  {nonStriker ? (
                    <BattingRow
                      name={nonStriker.name}
                      runs={nonStriker.runs}
                      balls={nonStriker.balls}
                      strikeRate={nonStriker.strikeRate}
                      onStrike={false}
                    />
                  ) : null}
                  {!striker && !nonStriker ? (
                    <p className="py-2 text-xs text-white/45">No batters at the crease.</p>
                  ) : null}
                </div>
                {bowler ? (
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                    <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-white/75">
                      <CircleDot className="h-3 w-3 shrink-0 text-amber-400" aria-hidden="true" />
                      <span className="truncate">{bowler.name}</span>
                      <span className="hidden text-white/35 sm:inline">bowling</span>
                    </span>
                    <span className="shrink-0 font-display text-sm font-bold tabular-nums text-white/85">
                      {bowler.wickets}/{bowler.runs}
                      <span className="ml-1.5 text-[11px] font-medium text-white/40">
                        {bowler.overs} ov · {bowler.economy.toFixed(1)} econ
                      </span>
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-col gap-3 border-t border-white/[0.06] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-white/35">This over</p>
              <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar" aria-label="Deliveries in this over">
                {thisOver.length === 0 ? (
                  <span className="text-xs text-white/40">New over — first ball coming up.</span>
                ) : (
                  thisOver.map((ball) => (
                    <span
                      key={`${ball.ballInOver}-${ball.text}-${ball.legal}`}
                      className={`flex h-8 min-w-8 items-center justify-center rounded-full border px-2 font-display text-sm font-extrabold leading-none ${ballPillClass(ball)}`}
                      title={`${ball.legal ? `Ball ${ball.ballInOver}` : 'Extra'} · ${ball.runs} run${ball.runs === 1 ? '' : 's'}${
                        ball.isWicket ? ` · Wicket (${ball.wicketType})` : ''
                      }`}
                    >
                      {ball.text}
                    </span>
                  ))
                )}
              </div>
            </div>
            <div className="sm:text-right">
              {lastWicket ? (
                <p className="text-xs text-white/45">
                  <span className="font-bold uppercase tracking-wider text-red-300/80">Last wicket</span>{' '}
                  <span className="font-semibold text-white/75">{lastWicket.batter}</span> · {lastWicket.type} b{' '}
                  {lastWicket.bowler} · {lastWicket.over}.{lastWicket.ball}
                </p>
              ) : (
                <p className="text-xs text-white/35">No wickets yet in this innings.</p>
              )}
              {result ? (
                <p className="mt-1 text-xs font-semibold text-lime-300">{result}</p>
              ) : null}
            </div>
          </div>
        </div>

        {/* Screen-reader live score announcement, separate from the visual score. */}
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {`${battingTeam.name} ${runs} for ${wickets} after ${overs} overs. Run rate ${runRate.toFixed(2)}.${
            chasing && requiredRuns !== null && requiredBalls !== null && requiredRuns > 0
              ? ` Need ${requiredRuns} runs from ${requiredBalls} balls.`
              : ''
          }${result ? ` ${result}.` : ''}`}
        </p>
      </div>

      {lastResult ? (
        <div className="flex items-start gap-2 px-1 text-xs text-white/40">
          <Trophy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80" aria-hidden="true" />
          <p>
            <span className="font-semibold text-white/55">Last match (loop {lastResult.loop}):</span> {lastResult.result}
          </p>
        </div>
      ) : null}
    </section>
  );
}
