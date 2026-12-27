import {
  BUCKETS,
  MATCH_ID,
  TOTAL_OVERS,
  type ApplyBallEvents,
  type BallScoreSummary,
  type BatterCard,
  type BatterStats,
  type BowlerCard,
  type BowlerStats,
  type Bucket,
  type DeliveryInput,
  type EngineBall,
  type ExtraType,
  type MatchInfo,
  type OpenPrediction,
  type OverBall,
  type Scorecard,
  type SimState,
  type TeamDef,
  type TeamId,
  type TeamInfo,
  type WicketType
} from '../shared/types';

export const MAX_BALLS_PER_BOWLER = 24;

export const TEAMS: Record<TeamId, TeamDef> = {
  IND: {
    id: 'IND',
    name: 'India',
    short: 'IND',
    primary: '#38bdf8',
    players: [
      { name: 'Arjun Mehta', role: 'batter', bowler: false },
      { name: 'Rohan Iyer', role: 'batter', bowler: false },
      { name: 'Vikram Singh', role: 'batter', bowler: false },
      { name: 'Dev Malhotra', role: 'batter', bowler: false },
      { name: 'Kabir Nair', role: 'batter', bowler: false },
      { name: 'Aditya Rao', role: 'wicket-keeper', bowler: false },
      { name: 'Sameer Khan', role: 'all-rounder', bowler: true },
      { name: 'Rahul Verma', role: 'all-rounder', bowler: true },
      { name: 'Jasprit Bora', role: 'bowler', bowler: true },
      { name: 'Yash Deshmukh', role: 'bowler', bowler: true },
      { name: 'Imran Sheikh', role: 'bowler', bowler: true }
    ]
  },
  AUS: {
    id: 'AUS',
    name: 'Australia',
    short: 'AUS',
    primary: '#facc15',
    players: [
      { name: 'Liam Carter', role: 'batter', bowler: false },
      { name: 'Ethan Walsh', role: 'batter', bowler: false },
      { name: 'Noah Mitchell', role: 'batter', bowler: false },
      { name: 'Jack Harper', role: 'batter', bowler: false },
      { name: 'Ollie Bennett', role: 'batter', bowler: false },
      { name: 'Marcus Lee', role: 'wicket-keeper', bowler: false },
      { name: 'Adam Foster', role: 'all-rounder', bowler: true },
      { name: 'Ben Sinclair', role: 'all-rounder', bowler: true },
      { name: 'Josh Palmer', role: 'bowler', bowler: true },
      { name: 'Mitch Dawson', role: 'bowler', bowler: true },
      { name: 'Pat Ellison', role: 'bowler', bowler: true }
    ]
  }
};

export const MATCH_INFO: MatchInfo = {
  id: MATCH_ID,
  title: 'India vs Australia · T20 Showcase',
  venue: 'Krikbuzz Arena, Bengaluru',
  totalOvers: TOTAL_OVERS,
  teamA: teamInfo('IND'),
  teamB: teamInfo('AUS'),
  status: 'live'
};

export function teamInfo(id: TeamId): TeamInfo {
  const t = TEAMS[id];
  return { id: t.id, name: t.name, short: t.short, primary: t.primary };
}

export function allPlayers(): { name: string; team: TeamId; role: string; bowler: boolean }[] {
  return (Object.keys(TEAMS) as TeamId[]).flatMap((team) =>
    TEAMS[team].players.map((p) => ({ name: p.name, team, role: p.role, bowler: p.bowler }))
  );
}

export function oversFromBalls(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRateOf(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round(((runs * 6) / legalBalls) * 100) / 100;
}

function emptyBatter(name: string): BatterStats {
  return { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: null };
}

function emptyBowler(name: string): BowlerStats {
  return { name, balls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0, dots: 0 };
}

function ensureBatter(state: SimState, name: string): BatterStats {
  if (!state.batting[name]) state.batting[name] = emptyBatter(name);
  return state.batting[name];
}

function ensureBowler(state: SimState, name: string): BowlerStats {
  if (!state.bowling[name]) state.bowling[name] = emptyBowler(name);
  return state.bowling[name];
}

/** Least-used eligible bowler; ties follow the squad order. Deterministic and restart-safe. */
export function pickNextBowler(state: SimState): string {
  const bowlers = TEAMS[state.bowlingTeam].players.filter((p) => p.bowler).map((p) => p.name);
  const eligible = bowlers.filter(
    (name) => name !== state.lastBowler && (state.bowling[name]?.balls ?? 0) < MAX_BALLS_PER_BOWLER
  );
  const pool = eligible.length > 0 ? eligible : bowlers.filter((n) => n !== state.lastBowler);
  const finalPool = pool.length > 0 ? pool : bowlers;
  let best = finalPool[0];
  let bestBalls = state.bowling[best]?.balls ?? 0;
  for (const name of finalPool.slice(1)) {
    const used = state.bowling[name]?.balls ?? 0;
    if (used < bestBalls) {
      best = name;
      bestBalls = used;
    }
  }
  return best;
}

export function createInitialState(loop: number): SimState {
  const first: TeamId = loop % 2 === 1 ? 'IND' : 'AUS';
  const second: TeamId = first === 'IND' ? 'AUS' : 'IND';
  const state: SimState = {
    loop,
    innings: 1,
    status: 'live',
    battingTeam: first,
    bowlingTeam: second,
    over: 1,
    legalBallsInOver: 0,
    totalLegalBalls: 0,
    runs: 0,
    wickets: 0,
    extras: 0,
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
    bowler: '',
    lastBowler: null,
    target: null,
    firstInningsRuns: null,
    firstInningsWickets: null,
    result: null,
    batting: {},
    bowling: {},
    thisOver: [],
    lastWicket: null
  };
  state.bowler = pickNextBowler(state);
  ensureBatter(state, TEAMS[first].players[0].name);
  ensureBatter(state, TEAMS[first].players[1].name);
  ensureBowler(state, state.bowler);
  return state;
}

export function startNextLoop(state: SimState): SimState {
  return createInitialState(state.loop + 1);
}

/**
 * The over a fan may predict right now.
 * - Before a ball of over N: over N itself is still open.
 * - Once over N is underway: the NEXT over (N+1) is open, locking on its first delivery.
 * - Once the innings is over or we are in the final over, nothing further is open.
 */
export function getOpenPrediction(state: SimState): OpenPrediction | null {
  if (state.status === 'match_complete') return null;
  if (state.legalBallsInOver === 0) {
    if (state.over >= 1 && state.over <= TOTAL_OVERS) {
      return { loop: state.loop, innings: state.innings, over: state.over };
    }
    return null;
  }
  const nextOver = state.over + 1;
  if (nextOver <= TOTAL_OVERS) {
    return { loop: state.loop, innings: state.innings, over: nextOver };
  }
  return null;
}

export function bucketForRuns(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** Exact bucket = 10, adjacent bucket = 3, otherwise 0. */
export function scorePrediction(predicted: Bucket, actualOverRuns: number): number {
  const actual = bucketForRuns(actualOverRuns);
  const predictedIndex = BUCKETS.indexOf(predicted);
  const actualIndex = BUCKETS.indexOf(actual);
  if (predictedIndex < 0) return 0;
  const diff = Math.abs(predictedIndex - actualIndex);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

function ballLabel(d: DeliveryInput, runsTotal: number): string {
  if (d.extraType === 'wd') return runsTotal > 1 ? `${runsTotal}wd` : 'wd';
  if (d.extraType === 'nb') return runsTotal > 1 ? `${runsTotal}nb` : 'nb';
  if (d.wicket) return 'W';
  return String(runsTotal);
}

function wicketDescription(type: WicketType, bowler: string): string {
  if (type === 'bowled') return `b ${bowler}`;
  if (type === 'caught') return `c & b ${bowler}`;
  return `lbw b ${bowler}`;
}

export function validateDelivery(state: SimState, d: DeliveryInput): void {
  if (state.status === 'match_complete') throw new Error('Match is complete');
  if (state.wickets >= 10) throw new Error('Innings is complete');
  if (!Number.isInteger(d.batRuns) || d.batRuns < 0) throw new Error('batRuns must be a non-negative integer');
  if (!Number.isInteger(d.extraRuns) || d.extraRuns < 0) throw new Error('extraRuns must be a non-negative integer');
  if (d.extraType === 'wd') {
    if (d.extraRuns < 1) throw new Error('A wide must add at least one run');
    if (d.batRuns !== 0) throw new Error('A wide cannot have runs off the bat');
    if (d.wicket) throw new Error('A wide cannot take a wicket in this scorer');
  } else if (d.extraType === 'nb') {
    if (d.extraRuns < 1) throw new Error('A no-ball must add at least one run');
    if (![0, 1, 2, 3, 4, 6].includes(d.batRuns)) throw new Error('Unsupported bat runs on a no-ball');
    if (d.wicket) throw new Error('A no-ball cannot take a wicket in this scorer');
  } else if (d.extraType === null) {
    if (d.extraRuns !== 0) throw new Error('Legal deliveries cannot carry extra runs');
    if (![0, 1, 2, 3, 4, 6].includes(d.batRuns)) throw new Error('Unsupported runs off the bat');
    if (d.wicket && d.batRuns !== 0) throw new Error('A wicket delivery cannot also score off the bat in this scorer');
  } else {
    throw new Error('Unknown extra type');
  }
}

export interface ApplyBallResult {
  state: SimState;
  ball: EngineBall;
  events: ApplyBallEvents;
  scorecard: Scorecard;
}

export function applyBall(state: SimState, delivery: DeliveryInput, matchId = MATCH_ID): ApplyBallResult {
  validateDelivery(state, delivery);
  const next: SimState = structuredClone(state);
  const battingPlayers = TEAMS[next.battingTeam].players;
  const strikerPlayer = battingPlayers[next.strikerIndex];
  const nonStrikerPlayer = battingPlayers[next.nonStrikerIndex];
  if (!strikerPlayer || !nonStrikerPlayer) throw new Error('Striker state is invalid');

  const batter = strikerPlayer.name;
  const nonStriker = nonStrikerPlayer.name;
  const bowler = next.bowler;
  const inningsBowled = next.innings;
  const overBowled = next.over;
  const ballInOver = next.legalBallsInOver + 1;
  const legal = delivery.extraType === null;
  const faced = delivery.extraType !== 'wd';
  const runsTotal = delivery.batRuns + delivery.extraRuns;

  const batterStats = ensureBatter(next, batter);
  ensureBatter(next, nonStriker);
  const bowlerStats = ensureBowler(next, bowler);

  if (faced) {
    batterStats.balls += 1;
    batterStats.runs += delivery.batRuns;
    if (delivery.batRuns === 4) batterStats.fours += 1;
    if (delivery.batRuns === 6) batterStats.sixes += 1;
  }

  if (legal) bowlerStats.balls += 1;
  bowlerStats.runs += runsTotal;
  if (legal && runsTotal === 0) bowlerStats.dots += 1;
  if (delivery.extraType === 'wd') bowlerStats.wides += 1;
  if (delivery.extraType === 'nb') bowlerStats.noBalls += 1;
  if (delivery.wicket) bowlerStats.wickets += 1;

  next.runs += runsTotal;
  next.extras += delivery.extraRuns;

  const overBall: OverBall = {
    over: overBowled,
    ballInOver,
    legal,
    runs: runsTotal,
    extraType: delivery.extraType,
    isWicket: Boolean(delivery.wicket),
    wicketType: delivery.wicket,
    text: ballLabel(delivery, runsTotal)
  };
  const overBallsForBall = [...next.thisOver, overBall];
  next.thisOver = overBallsForBall;

  let dismissed: string | null = null;
  if (delivery.wicket) {
    dismissed = batter;
    batterStats.out = true;
    batterStats.dismissal = wicketDescription(delivery.wicket, bowler);
    next.wickets += 1;
    next.lastWicket = {
      batter,
      type: delivery.wicket,
      bowler,
      over: overBowled,
      ball: ballInOver,
      score: `${next.runs}/${next.wickets}`
    };
    if (next.wickets < 10) {
      const newBatter = battingPlayers[next.nextBatterIndex];
      if (!newBatter) throw new Error('No new batter available');
      ensureBatter(next, newBatter.name);
      next.strikerIndex = next.nextBatterIndex;
      next.nextBatterIndex += 1;
    }
  } else if (delivery.batRuns % 2 === 1) {
    const tmp = next.strikerIndex;
    next.strikerIndex = next.nonStrikerIndex;
    next.nonStrikerIndex = tmp;
  }

  if (legal) {
    next.legalBallsInOver += 1;
    next.totalLegalBalls += 1;
  }

  // Snapshot the innings for this ball's scorecard before any end-of-over / end-of-innings transition.
  const snapshot: SimState = structuredClone(next);
  snapshot.thisOver = overBallsForBall;
  const scorecard = scorecardFromState(snapshot, new Date().toISOString(), matchId);

  const overEnded = legal && next.legalBallsInOver === 6;
  const allOut = next.wickets >= 10;
  const oversComplete = overEnded && overBowled >= TOTAL_OVERS;
  const chased = next.innings === 2 && next.target !== null && next.runs >= next.target;
  const inningsOver = allOut || oversComplete || chased;

  const events: ApplyBallEvents = {
    overEnded,
    inningsEnded: null,
    matchEnded: false,
    completedOver: overEnded || inningsOver ? { innings: inningsBowled, over: overBowled } : null
  };

  if (inningsOver) {
    events.inningsEnded = inningsBowled;
    if (inningsBowled === 1) {
      next.firstInningsRuns = next.runs;
      next.firstInningsWickets = next.wickets;
      next.target = next.runs + 1;
      const newBatting: TeamId = next.bowlingTeam;
      const newBowling: TeamId = next.battingTeam;
      next.innings = 2;
      next.battingTeam = newBatting;
      next.bowlingTeam = newBowling;
      next.over = 1;
      next.legalBallsInOver = 0;
      next.totalLegalBalls = 0;
      next.runs = 0;
      next.wickets = 0;
      next.extras = 0;
      next.strikerIndex = 0;
      next.nonStrikerIndex = 1;
      next.nextBatterIndex = 2;
      next.batting = {};
      next.bowling = {};
      next.thisOver = [];
      next.lastWicket = null;
      next.lastBowler = null;
      next.status = 'live';
      next.result = null;
      const openers = TEAMS[newBatting].players;
      ensureBatter(next, openers[0].name);
      ensureBatter(next, openers[1].name);
      next.bowler = pickNextBowler(next);
      ensureBowler(next, next.bowler);
    } else {
      const firstRuns = next.firstInningsRuns ?? 0;
      const chaseRuns = next.runs;
      const chaseWickets = next.wickets;
      const chasing = TEAMS[next.battingTeam];
      const defending = TEAMS[next.bowlingTeam];
      if (chaseRuns > firstRuns) {
        const wicketsLeft = 10 - chaseWickets;
        const ballsLeft = TOTAL_OVERS * 6 - next.totalLegalBalls;
        const ballsText = ballsLeft > 0 ? ` (${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} remaining)` : '';
        next.result = `${chasing.name} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}${ballsText}`;
      } else if (chaseRuns === firstRuns) {
        next.result = 'Match tied';
      } else {
        const margin = firstRuns - chaseRuns;
        next.result = `${defending.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
      }
      next.status = 'match_complete';
      next.result = next.result;
      events.matchEnded = true;
    }
  } else if (overEnded) {
    next.over = overBowled + 1;
    next.legalBallsInOver = 0;
    next.lastBowler = bowler;
    // End of over swaps the strike.
    const tmp = next.strikerIndex;
    next.strikerIndex = next.nonStrikerIndex;
    next.nonStrikerIndex = tmp;
    next.thisOver = [];
    next.bowler = pickNextBowler(next);
    ensureBowler(next, next.bowler);
  }

  const ball: EngineBall = {
    matchId,
    loop: state.loop,
    innings: inningsBowled,
    over: overBowled,
    ballInOver,
    legal,
    runs: runsTotal,
    batRuns: delivery.batRuns,
    extras: delivery.extraRuns,
    extraType: delivery.extraType,
    isWicket: Boolean(delivery.wicket),
    wicketType: delivery.wicket,
    dismissed,
    batter,
    nonStriker,
    bowler,
    thisOver: overBallsForBall
  };

  return { state: next, ball, events, scorecard };
}

export interface SimDelivery {
  delivery: DeliveryInput;
  label: string;
}

/** Weighted T20 delivery generator. Takes an RNG so tests can inject a deterministic sequence. */
export function simulateDelivery(rng: () => number = Math.random): SimDelivery {
  const r = rng();
  // wicket 4.2% | wide 3.2% | no-ball 1.4% | 0 30% | 1 33% | 2 12.2% | 3 1% | 4 9.5% | 6 5.5%
  const table: { max: number; kind: string }[] = [
    { max: 0.042, kind: 'wicket' },
    { max: 0.074, kind: 'wide' },
    { max: 0.088, kind: 'noball' },
    { max: 0.388, kind: '0' },
    { max: 0.718, kind: '1' },
    { max: 0.84, kind: '2' },
    { max: 0.85, kind: '3' },
    { max: 0.945, kind: '4' },
    { max: 1.0, kind: '6' }
  ];
  let kind = '1';
  for (const row of table) {
    if (r < row.max) {
      kind = row.kind;
      break;
    }
  }

  if (kind === 'wicket') {
    const w = rng();
    const wicket: WicketType = w < 0.34 ? 'bowled' : w < 0.84 ? 'caught' : 'lbw';
    return { delivery: { batRuns: 0, extraType: null, extraRuns: 0, wicket }, label: 'wicket' };
  }
  if (kind === 'wide') {
    return { delivery: { batRuns: 0, extraType: 'wd', extraRuns: 1, wicket: null }, label: 'wide' };
  }
  if (kind === 'noball') {
    const n = rng();
    const batRuns = n < 0.35 ? 0 : n < 0.75 ? 1 : n < 0.85 ? 2 : n < 0.97 ? 4 : 6;
    return { delivery: { batRuns, extraType: 'nb', extraRuns: 1, wicket: null }, label: 'no-ball' };
  }
  return {
    delivery: { batRuns: Number(kind), extraType: null, extraRuns: 0, wicket: null },
    label: kind
  };
}

export function scoreSummary(scorecard: Scorecard): BallScoreSummary {
  return {
    runs: scorecard.runs,
    wickets: scorecard.wickets,
    overs: scorecard.overs,
    legalBalls: scorecard.legalBalls,
    runRate: scorecard.runRate
  };
}

function batterCard(stats: BatterStats | undefined, name: string): BatterCard {
  const s = stats ?? emptyBatter(name);
  return {
    ...s,
    strikeRate: s.balls > 0 ? Math.round((s.runs / s.balls) * 10000) / 100 : 0
  };
}

function bowlerCard(stats: BowlerStats | undefined, name: string): BowlerCard {
  const s = stats ?? emptyBowler(name);
  return {
    ...s,
    overs: oversFromBalls(s.balls),
    economy: s.balls > 0 ? Math.round((s.runs / (s.balls / 6)) * 100) / 100 : 0
  };
}

export function scorecardFromState(state: SimState, now = new Date().toISOString(), matchId = MATCH_ID): Scorecard {
  const battingTeam = TEAMS[state.battingTeam];
  const bowlingTeam = TEAMS[state.bowlingTeam];
  const strikerDef = battingTeam.players[state.strikerIndex];
  const nonStrikerDef = battingTeam.players[state.nonStrikerIndex];

  const strikerStats = strikerDef ? state.batting[strikerDef.name] : undefined;
  const nonStrikerStats = nonStrikerDef ? state.batting[nonStrikerDef.name] : undefined;
  const striker = strikerDef && strikerStats && !strikerStats.out ? batterCard(strikerStats, strikerDef.name) : null;
  const nonStriker =
    nonStrikerDef && nonStrikerStats && !nonStrikerStats.out ? batterCard(nonStrikerStats, nonStrikerDef.name) : null;

  const target = state.innings === 2 ? state.target : null;
  const requiredRuns = target !== null ? Math.max(0, target - state.runs) : null;
  const requiredBalls = state.innings === 2 ? Math.max(0, TOTAL_OVERS * 6 - state.totalLegalBalls) : null;
  const requiredRate =
    requiredRuns !== null && requiredBalls !== null && requiredBalls > 0
      ? Math.round((requiredRuns * 6 * 100) / requiredBalls) / 100
      : null;

  return {
    matchId,
    loop: state.loop,
    innings: state.innings,
    status: state.status,
    battingTeam: teamInfo(state.battingTeam),
    bowlingTeam: teamInfo(state.bowlingTeam),
    runs: state.runs,
    wickets: state.wickets,
    legalBalls: state.totalLegalBalls,
    overs: oversFromBalls(state.totalLegalBalls),
    runRate: runRateOf(state.runs, state.totalLegalBalls),
    extras: state.extras,
    target,
    requiredRuns,
    requiredBalls,
    requiredRate,
    totalOvers: TOTAL_OVERS,
    striker,
    nonStriker,
    bowler: state.bowler ? bowlerCard(state.bowling[state.bowler], state.bowler) : null,
    thisOver: state.thisOver,
    lastWicket: state.lastWicket,
    result: state.result,
    updatedAt: now
  };
}

export function extraLabel(extraType: ExtraType): string {
  if (extraType === 'wd') return 'wide';
  if (extraType === 'nb') return 'no-ball';
  return '';
}
