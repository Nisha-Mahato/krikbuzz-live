import type { PoolClient } from 'pg';
import { pool, query } from './db';
import type {
  BallRow,
  Bucket,
  ChatMessage,
  ExtraType,
  LeaderboardEntry,
  PredictionRow,
  SimState,
  WicketType
} from '../shared/types';

type Db = Pick<PoolClient, 'query'>;

export interface MatchStateRecord {
  state: SimState;
  loopNo: number;
  lastSeq: number;
  lastResult: { loop: number; result: string; innings: 1 | 2; firstInningsRuns: number | null } | null;
  updatedAt: string;
}

function num(value: string | number): number {
  return typeof value === 'number' ? value : Number(value);
}

export function toBallRow(row: Record<string, unknown>): BallRow {
  return {
    seq: num(row.seq as string | number),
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
  };
}

const BALL_COLUMNS = `seq, match_id, loop_no, innings, over_no, ball_in_over, legal, runs_total, runs_bat, extras,
  extra_type, is_wicket, wicket_type, dismissed, batter, non_striker, bowler, commentary, commentary_source, created_at`;

export async function getBallsSince(matchId: string, since: number): Promise<BallRow[]> {
  const result = await query(`SELECT ${BALL_COLUMNS} FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`, [
    matchId,
    since
  ]);
  return result.rows.map((r) => toBallRow(r));
}

export async function getLatestSeq(matchId: string, db: Db = pool): Promise<number> {
  const result = await db.query('SELECT last_seq FROM match_state WHERE match_id = $1', [matchId]);
  return result.rows[0] ? num(result.rows[0].last_seq as string | number) : 0;
}

export async function getMatchStateRecord(matchId: string, db: Db = pool): Promise<MatchStateRecord | null> {
  const result = await db.query('SELECT state, loop_no, last_seq, last_result, updated_at FROM match_state WHERE match_id = $1', [
    matchId
  ]);
  const row = result.rows[0];
  if (!row) return null;
  return {
    state: row.state as SimState,
    loopNo: row.loop_no as number,
    lastSeq: num(row.last_seq as string | number),
    lastResult: (row.last_result as MatchStateRecord['lastResult']) ?? null,
    updatedAt: new Date(row.updated_at as string | Date).toISOString()
  };
}

export async function getLeaderboard(matchId: string, db: Db = pool): Promise<LeaderboardEntry[]> {
  const result = await db.query(
    `SELECT u.id AS user_id, u.name,
            COALESCE(SUM(p.score), 0)::int AS points,
            COUNT(*) FILTER (WHERE p.score = 10)::int AS exact_hits,
            COUNT(*) FILTER (WHERE p.score = 3)::int AS adjacent_hits,
            COUNT(*) FILTER (WHERE p.score IS NOT NULL)::int AS scored_predictions
     FROM predictions p
     JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 AND p.score IS NOT NULL
     GROUP BY u.id, u.name
     ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.id ASC
     LIMIT 100`,
    [matchId]
  );
  return result.rows.map((row, index) => ({
    rank: index + 1,
    userId: num(row.user_id as string | number),
    name: row.name as string,
    points: row.points as number,
    exactHits: row.exact_hits as number,
    adjacentHits: row.adjacent_hits as number,
    scoredPredictions: row.scored_predictions as number
  }));
}

export async function getMyPredictions(
  userId: number,
  matchId: string,
  loop: number,
  db: Db = pool
): Promise<PredictionRow[]> {
  const result = await db.query(
    `SELECT id, loop_no, innings, over_no, bucket, score, created_at
     FROM predictions WHERE user_id = $1 AND match_id = $2 AND loop_no = $3
     ORDER BY innings ASC, over_no ASC`,
    [userId, matchId, loop]
  );
  return result.rows.map((row) => ({
    id: num(row.id as string | number),
    loop: row.loop_no as number,
    innings: row.innings as number,
    over: row.over_no as number,
    bucket: row.bucket as Bucket,
    score: (row.score as number | null) ?? null,
    createdAt: new Date(row.created_at as string | Date).toISOString()
  }));
}

export async function getChatMessages(matchId: string, limit = 60): Promise<ChatMessage[]> {
  const safeLimit = Math.max(1, Math.min(100, limit));
  const result = await query(
    `SELECT c.id, c.match_id, c.text, c.created_at, u.id AS user_id, u.name
     FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT $2`,
    [matchId, safeLimit]
  );
  return result.rows
    .map((row) => ({
      id: num(row.id as string | number),
      matchId: row.match_id as string,
      user: { id: num(row.user_id as string | number), name: row.name as string },
      text: row.text as string,
      createdAt: new Date(row.created_at as string | Date).toISOString()
    }))
    .reverse();
}
