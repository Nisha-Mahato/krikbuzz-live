import type { PoolClient } from 'pg';
import { withTransaction } from './db';
import { MATCH_ID } from '../shared/types';
import {
  MATCH_INFO,
  allPlayers,
  getOpenPrediction,
  oversFromBalls,
  runRateOf,
  scorecardFromState,
  TEAMS,
  teamInfo
} from './engine';
import { getLeaderboard, getMatchStateRecord, type MatchStateRecord } from './repository';
import type {
  BallRow,
  BatterCard,
  BowlerCard,
  ExtraType,
  LeaderboardEntry,
  OpenPrediction,
  Scorecard,
  TeamInfo,
  WicketType
} from '../shared/types';

export interface BattingFact {
  name: string;
  team: string;
  teamName: string;
  innings: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
}

export interface BowlingFact {
  name: string;
  team: string;
  teamName: string;
  innings: number;
  balls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
  dots: number;
}

export interface DeliveryFact {
  seq: number;
  over: number;
  ballInOver: number;
  legal: boolean;
  runs: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: WicketType | null;
  text: string;
}

export interface OverFact {
  loop: number;
  innings: number;
  over: number;
  runs: number;
  balls: number;
  legalBalls: number;
  wickets: number;
  deliveries: DeliveryFact[];
}

export interface InningsFact {
  loop: number;
  innings: number;
  battingTeam: TeamInfo;
  bowlingTeam: TeamInfo;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  target: number | null;
  status: string;
  topScorer: BattingFact | null;
  bestBowler: BowlingFact | null;
  highlights: string[];
  summarySource: string | null;
}

export interface WicketFact {
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  wicketType: WicketType;
}

export interface LastResultFact {
  loop: number;
  result: string;
  innings: 1 | 2;
  firstInningsRuns: number | null;
}

export interface MatchFacts {
  matchId: string;
  title: string;
  venue: string;
  generatedAt: string;
  loop: number;
  innings: number;
  matchStatus: 'live' | 'match_complete';
  battingTeam: TeamInfo;
  bowlingTeam: TeamInfo;
  firstInningsTeam: TeamInfo;
  secondInningsTeam: TeamInfo;
  score: {
    runs: number;
    wickets: number;
    legalBalls: number;
    overs: string;
    runRate: number;
    extras: number;
    target: number | null;
    requiredRuns: number | null;
    requiredBalls: number | null;
    requiredRate: number | null;
  };
  striker: BatterCard | null;
  nonStriker: BatterCard | null;
  bowler: BowlerCard | null;
  thisOver: string[];
  openPrediction: OpenPrediction | null;
  result: string | null;
  inningsList: InningsFact[];
  batting: BattingFact[];
  bowling: BowlingFact[];
  topScorer: BattingFact | null;
  currentInningsTopScorer: BattingFact | null;
  bestBowler: BowlingFact | null;
  mostFours: BattingFact | null;
  mostSixes: BattingFact | null;
  lastWicket: WicketFact | null;
  recentWickets: WicketFact[];
  overs: OverFact[];
  lastCompletedOver: OverFact | null;
  currentOver: OverFact | null;
  lastWicketOfMatch: WicketFact | null;
  leaderboard: LeaderboardEntry[];
  lastResult: LastResultFact | null;
  recentBalls: BallRow[];
}

const playerMeta = new Map(allPlayers().map((p) => [p.name, { team: p.team, teamName: TEAMS[p.team].name }]));

async function buildWithDb(db: PoolClient, matchId: string): Promise<MatchFacts> {
  const record = await getMatchStateRecord(matchId, db);
  if (!record) throw new Error('Match not found');
  const state = record.state;
  const loop = state.loop;
  const scorecard: Scorecard = scorecardFromState(state);

  const [battingRes, bowlingRes, oversRes, wicketsRes, recentRes, inningsRes, leaderboardRes] = await Promise.all([
    db.query(
      `SELECT batter,
              MIN(innings)::int AS first_innings,
              MAX(innings)::int AS last_innings,
              COALESCE(SUM(bat_runs), 0)::int AS runs,
              COUNT(*) FILTER (WHERE faced)::int AS balls,
              COUNT(*) FILTER (WHERE bat_runs = 4)::int AS fours,
              COUNT(*) FILTER (WHERE bat_runs = 6)::int AS sixes,
              COALESCE(BOOL_OR(dismissed = batter), false) AS out
       FROM balls WHERE match_id = $1 AND loop_no = $2
       GROUP BY batter
       ORDER BY runs DESC, balls ASC, batter ASC`,
      [matchId, loop]
    ),
    db.query(
      `SELECT bowler,
              MIN(innings)::int AS first_innings,
              MAX(innings)::int AS last_innings,
              COALESCE(SUM(CASE WHEN legal THEN 1 ELSE 0 END), 0)::int AS balls,
              COALESCE(SUM(runs_total), 0)::int AS runs,
              COALESCE(SUM(CASE WHEN is_wicket THEN 1 ELSE 0 END), 0)::int AS wickets,
              COALESCE(SUM(CASE WHEN extra_type = 'wd' THEN 1 ELSE 0 END), 0)::int AS wides,
              COALESCE(SUM(CASE WHEN extra_type = 'nb' THEN 1 ELSE 0 END), 0)::int AS no_balls,
              COALESCE(SUM(CASE WHEN legal AND runs_total = 0 THEN 1 ELSE 0 END), 0)::int AS dots
       FROM balls WHERE match_id = $1 AND loop_no = $2
       GROUP BY bowler
       ORDER BY wickets DESC, runs ASC, bowler ASC`,
      [matchId, loop]
    ),
    db.query(
      `SELECT loop_no, innings, over_no,
              COALESCE(SUM(runs_total), 0)::int AS runs,
              COUNT(*)::int AS balls,
              COUNT(*) FILTER (WHERE legal)::int AS legal_balls,
              COUNT(*) FILTER (WHERE is_wicket)::int AS wickets,
              json_agg(json_build_object(
                'seq', seq, 'over', over_no, 'ballInOver', ball_in_over, 'legal', legal,
                'runs', runs_total, 'extraType', extra_type, 'isWicket', is_wicket,
                'wicketType', wicket_type
              ) ORDER BY seq ASC) AS deliveries
       FROM balls WHERE match_id = $1 AND loop_no = $2
       GROUP BY loop_no, innings, over_no
       ORDER BY innings ASC, over_no ASC`,
      [matchId, loop]
    ),
    db.query(
      `SELECT seq, innings, over_no, ball_in_over, batter, bowler, wicket_type
       FROM balls WHERE match_id = $1 AND loop_no = $2 AND is_wicket
       ORDER BY seq DESC LIMIT 10`,
      [matchId, loop]
    ),
    db.query(
      `SELECT seq, match_id, loop_no, innings, over_no, ball_in_over, legal, runs_total, runs_bat, extras,
              extra_type, is_wicket, wicket_type, dismissed, batter, non_striker, bowler,
              commentary, commentary_source, created_at
       FROM balls WHERE match_id = $1 AND loop_no = $2 ORDER BY seq DESC LIMIT 12`,
      [matchId, loop]
    ),
    db.query(
      `SELECT loop_no, innings_no, batting_team, bowling_team, runs, wickets, legal_balls, extras,
              status, summary, summary_source
       FROM innings WHERE match_id = $1 AND loop_no = $2 ORDER BY innings_no ASC`,
      [matchId, loop]
    ),
    getLeaderboard(matchId, db)
  ]);

  const batting: BattingFact[] = battingRes.rows.map((row) => {
    const meta = playerMeta.get(row.batter as string);
    const balls = row.balls as number;
    const runs = row.runs as number;
    return {
      name: row.batter as string,
      team: meta?.team ?? '',
      teamName: meta?.teamName ?? '',
      innings: row.last_innings as number,
      runs,
      balls,
      fours: row.fours as number,
      sixes: row.sixes as number,
      strikeRate: balls > 0 ? Math.round((runs / balls) * 10000) / 100 : 0,
      out: Boolean(row.out)
    };
  });

  const bowling: BowlingFact[] = bowlingRes.rows.map((row) => {
    const meta = playerMeta.get(row.bowler as string);
    const balls = row.balls as number;
    const runs = row.runs as number;
    return {
      name: row.bowler as string,
      team: meta?.team ?? '',
      teamName: meta?.teamName ?? '',
      innings: row.last_innings as number,
      balls,
      overs: oversFromBalls(balls),
      runs,
      wickets: row.wickets as number,
      economy: balls > 0 ? Math.round((runs / (balls / 6)) * 100) / 100 : 0,
      wides: row.wides as number,
      noBalls: row.no_balls as number,
      dots: row.dots as number
    };
  });

  const overs: OverFact[] = oversRes.rows.map((row) => ({
    loop: row.loop_no as number,
    innings: row.innings as number,
    over: row.over_no as number,
    runs: row.runs as number,
    balls: row.balls as number,
    legalBalls: row.legal_balls as number,
    wickets: row.wickets as number,
    deliveries: ((row.deliveries as Record<string, unknown>[]) ?? []).map((d) => ({
      seq: Number(d.seq),
      over: Number(d.over),
      ballInOver: Number(d.ballInOver),
      legal: Boolean(d.legal),
      runs: Number(d.runs),
      extraType: (d.extraType as ExtraType) ?? null,
      isWicket: Boolean(d.isWicket),
      wicketType: (d.wicketType as WicketType | null) ?? null,
      text: ''
    }))
  }));

  const recentWickets: WicketFact[] = wicketsRes.rows.map((row) => ({
    seq: Number(row.seq),
    innings: row.innings as number,
    over: row.over_no as number,
    ballInOver: row.ball_in_over as number,
    batter: row.batter as string,
    bowler: row.bowler as string,
    wicketType: row.wicket_type as WicketType
  }));

  const recentBalls: BallRow[] = recentRes.rows
    .map((row) => ({
      seq: Number(row.seq),
      matchId: row.match_id as string,
      loop: row.loop_no as number,
      innings: row.innings as number,
      over: row.over_no as number,
      ballInOver: row.ball_in_over as number,
      legal: Boolean(row.legal),
      runs: row.runs_total as number,
      batRuns: row.runs_bat as number,
      extras: row.extras as number,
      extraType: (row.extra_type as ExtraType) ?? null,
      isWicket: Boolean(row.is_wicket),
      wicketType: (row.wicket_type as WicketType | null) ?? null,
      dismissed: (row.dismissed as string | null) ?? null,
      batter: row.batter as string,
      nonStriker: row.non_striker as string,
      bowler: row.bowler as string,
      commentary: (row.commentary as string | null) ?? null,
      commentarySource: (row.commentary_source as 'ai' | 'template' | null) ?? null,
      createdAt: new Date(row.created_at as string | Date).toISOString()
    }))
    .reverse();

  const firstBatting: TeamInfo = scorecard.innings === 1 ? scorecard.battingTeam : scorecard.bowlingTeam;
  const secondBatting: TeamInfo = scorecard.innings === 2 ? scorecard.battingTeam : scorecard.bowlingTeam;

  const inningsFacts: InningsFact[] = inningsRes.rows.map((row) => {
    const n = row.innings_no as number;
    const runs = row.runs as number;
    const legalBalls = row.legal_balls as number;
    const candidates = batting
      .filter((b) => b.innings === n && (n === 1 ? b.team === firstBatting.id : b.team === secondBatting.id))
      .sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const top = candidates.find((b) => b.runs > 0) ?? null;
    const bowlers = bowling
      .filter((b) => b.innings === n && (n === 1 ? b.team === secondBatting.id : b.team === firstBatting.id))
      .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy || b.balls - a.balls);
    const best = bowlers.find((b) => b.wickets > 0) ?? null;
    const inningsTarget = n === 2 ? ((inningsRes.rows.find((r) => r.innings_no === 1)?.runs as number | undefined) ?? 0) + 1 : null;
    const summary = row.summary as { highlights?: unknown } | null;
    return {
      loop: row.loop_no as number,
      innings: n,
      battingTeam: teamInfo(row.batting_team as 'IND' | 'AUS'),
      bowlingTeam: teamInfo(row.bowling_team as 'IND' | 'AUS'),
      runs,
      wickets: row.wickets as number,
      legalBalls,
      overs: oversFromBalls(legalBalls),
      runRate: runRateOf(runs, legalBalls),
      extras: row.extras as number,
      target: inningsTarget,
      status: row.status as string,
      topScorer: top,
      bestBowler: best,
      highlights: Array.isArray(summary?.highlights) ? (summary.highlights as string[]) : [],
      summarySource: (row.summary_source as string | null) ?? null
    };
  });

  const topScorer = batting.find((b) => b.runs > 0) ?? null;
  const currentInningsTopScorer = batting.find((b) => b.innings === state.innings && b.runs > 0) ?? null;
  const bestBowler = bowling.find((b) => b.wickets > 0) ?? null;
  const mostFours = [...batting].filter((b) => b.fours > 0).sort((a, b) => b.fours - a.fours || b.runs - a.runs)[0] ?? null;
  const mostSixes = [...batting].filter((b) => b.sixes > 0).sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)[0] ?? null;

  const lastCompletedOver =
    [...overs].filter((o) => o.innings === state.innings && o.over < state.over).sort((a, b) => b.over - a.over)[0] ??
    [...overs].filter((o) => o.innings < state.innings).sort((a, b) => b.innings - a.innings || b.over - a.over)[0] ??
    null;
  const currentOver =
    [...overs].filter((o) => o.innings === state.innings && o.over === state.over).sort((a, b) => b.over - a.over)[0] ??
    null;

  const lastResult: LastResultFact | null = record.lastResult
    ? {
        loop: record.lastResult.loop,
        result: record.lastResult.result,
        innings: record.lastResult.innings,
        firstInningsRuns: record.lastResult.firstInningsRuns ?? null
      }
    : null;

  return {
    matchId,
    title: MATCH_INFO.title,
    venue: MATCH_INFO.venue,
    generatedAt: new Date().toISOString(),
    loop,
    innings: state.innings,
    matchStatus: state.status,
    battingTeam: scorecard.battingTeam,
    bowlingTeam: scorecard.bowlingTeam,
    firstInningsTeam: firstBatting,
    secondInningsTeam: secondBatting,
    score: {
      runs: scorecard.runs,
      wickets: scorecard.wickets,
      legalBalls: scorecard.legalBalls,
      overs: scorecard.overs,
      runRate: scorecard.runRate,
      extras: scorecard.extras,
      target: scorecard.target,
      requiredRuns: scorecard.requiredRuns,
      requiredBalls: scorecard.requiredBalls,
      requiredRate: scorecard.requiredRate
    },
    striker: scorecard.striker,
    nonStriker: scorecard.nonStriker,
    bowler: scorecard.bowler,
    thisOver: scorecard.thisOver.map((b) => b.text),
    openPrediction: getOpenPrediction(state),
    result: state.result,
    inningsList: inningsFacts,
    batting,
    bowling,
    topScorer,
    currentInningsTopScorer,
    bestBowler,
    mostFours,
    mostSixes,
    lastWicket: recentWickets[0] ?? null,
    recentWickets,
    overs,
    lastCompletedOver,
    currentOver,
    lastWicketOfMatch: recentWickets[0] ?? null,
    leaderboard: leaderboardRes,
    lastResult,
    recentBalls
  };
}

/** Consistent snapshot: all queries run in one REPEATABLE READ transaction. */
export async function buildMatchFacts(matchId = MATCH_ID): Promise<MatchFacts> {
  return withTransaction(async (client) => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return buildWithDb(client, matchId);
  });
}
