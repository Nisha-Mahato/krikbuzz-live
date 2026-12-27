import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import bcrypt from 'bcryptjs';
import { config } from './config';
import { createInitialState, MATCH_INFO, teamInfo } from './engine';
import type { SimState } from '../shared/types';

const useSsl = /\bsslmode=(require|verify-ca|verify-full)\b/i.test(config.databaseUrl);
export const databaseSsl = useSsl ? { rejectUnauthorized: false } : undefined;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: config.databasePoolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: databaseSsl
});

pool.on('error', (err) => {
  // An idle client error must never crash the API process.
  console.error('[db] idle client error:', err.message);
});

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Connection may already be broken; the original error is more useful.
    }
    throw err;
  } finally {
    client.release();
  }
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  venue TEXT NOT NULL,
  total_overs INTEGER NOT NULL DEFAULT 20,
  team_a JSONB NOT NULL,
  team_b JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS match_state (
  match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  loop_no INTEGER NOT NULL DEFAULT 1,
  state JSONB NOT NULL,
  last_seq BIGINT NOT NULL DEFAULT 0,
  last_result JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS innings (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop_no INTEGER NOT NULL,
  innings_no INTEGER NOT NULL CHECK (innings_no IN (1, 2)),
  batting_team TEXT NOT NULL,
  bowling_team TEXT NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  wickets INTEGER NOT NULL DEFAULT 0,
  legal_balls INTEGER NOT NULL DEFAULT 0,
  extras INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'completed')),
  summary JSONB,
  summary_source TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  PRIMARY KEY (match_id, loop_no, innings_no)
);

CREATE SEQUENCE IF NOT EXISTS ball_seq START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS balls (
  id BIGSERIAL PRIMARY KEY,
  seq BIGINT NOT NULL UNIQUE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop_no INTEGER NOT NULL,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_no INTEGER NOT NULL,
  ball_in_over INTEGER NOT NULL,
  legal BOOLEAN NOT NULL,
  runs_total INTEGER NOT NULL,
  runs_bat INTEGER NOT NULL,
  extras INTEGER NOT NULL DEFAULT 0,
  extra_type TEXT,
  is_wicket BOOLEAN NOT NULL DEFAULT false,
  wicket_type TEXT,
  dismissed TEXT,
  batter TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler TEXT NOT NULL,
  bat_runs INTEGER NOT NULL DEFAULT 0,
  faced BOOLEAN NOT NULL DEFAULT true,
  wicket_credit BOOLEAN NOT NULL DEFAULT false,
  commentary TEXT,
  commentary_source TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
CREATE INDEX IF NOT EXISTS idx_balls_match_loop_innings_over ON balls(match_id, loop_no, innings, over_no);
CREATE INDEX IF NOT EXISTS idx_balls_batter ON balls(match_id, loop_no, batter);
CREATE INDEX IF NOT EXISTS idx_balls_bowler ON balls(match_id, loop_no, bowler);

CREATE TABLE IF NOT EXISTS predictions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop_no INTEGER NOT NULL,
  innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
  over_no INTEGER NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  score INTEGER,
  scored_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT predictions_one_per_over UNIQUE (user_id, match_id, loop_no, innings, over_no)
);
CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions(match_id, loop_no, innings, over_no);
CREATE INDEX IF NOT EXISTS idx_predictions_user ON predictions(user_id, match_id);

CREATE TABLE IF NOT EXISTS chat_messages (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS chat_attempts (
  id BIGSERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_attempts_user_time ON chat_attempts(user_id, match_id, created_at DESC);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL DEFAULT 'demo',
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_success_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id, match_id);
`;

export async function migrate(): Promise<void> {
  await pool.query(SCHEMA_SQL);
}

async function upsertSeedUser(email: string, password: string, name: string, role: 'fan' | 'admin'): Promise<void> {
  const hash = await bcrypt.hash(password, 10);
  await query(
    `INSERT INTO users (email, password_hash, name, role)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, name = EXCLUDED.name, role = EXCLUDED.role`,
    [email.toLowerCase(), hash, name, role]
  );
}

export async function seed(): Promise<void> {
  if (config.adminEmail === config.fanEmail) {
    throw new Error('ADMIN_EMAIL and FAN_EMAIL must be different accounts');
  }
  await upsertSeedUser(config.adminEmail, config.adminPassword, config.adminName, 'admin');
  await upsertSeedUser(config.fanEmail, config.fanPassword, config.fanName, 'fan');

  await query(
    `INSERT INTO matches (id, title, venue, total_overs, team_a, team_b)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, venue = EXCLUDED.venue,
       total_overs = EXCLUDED.total_overs, team_a = EXCLUDED.team_a, team_b = EXCLUDED.team_b`,
    [
      MATCH_INFO.id,
      MATCH_INFO.title,
      MATCH_INFO.venue,
      MATCH_INFO.totalOvers,
      JSON.stringify(teamInfo('IND')),
      JSON.stringify(teamInfo('AUS'))
    ]
  );
}

/** Create the demo simulator state on first boot; leave an existing match untouched so it resumes. */
export async function ensureDemoState(): Promise<void> {
  const existing = await query<{ match_id: string }>('SELECT match_id FROM match_state WHERE match_id = $1', [
    MATCH_INFO.id
  ]);
  if (existing.rowCount && existing.rowCount > 0) {
    const row = await query<{ state: SimState }>('SELECT state FROM match_state WHERE match_id = $1', [MATCH_INFO.id]);
    const state = row.rows[0]?.state;
    if (state) {
      await query(
        `INSERT INTO innings (match_id, loop_no, innings_no, batting_team, bowling_team, status)
         VALUES ($1, $2, $3, $4, $5, 'live')
         ON CONFLICT (match_id, loop_no, innings_no) DO NOTHING`,
        [MATCH_INFO.id, state.loop, state.innings, state.battingTeam, state.bowlingTeam]
      );
    }
    return;
  }

  const state = createInitialState(1);
  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO match_state (match_id, loop_no, state, last_seq) VALUES ($1, $2, $3, 0)
       ON CONFLICT (match_id) DO NOTHING`,
      [MATCH_INFO.id, state.loop, JSON.stringify(state)]
    );
    await client.query(
      `INSERT INTO innings (match_id, loop_no, innings_no, batting_team, bowling_team, status)
       VALUES ($1, $2, $3, $4, $5, 'live')
       ON CONFLICT (match_id, loop_no, innings_no) DO NOTHING`,
      [MATCH_INFO.id, state.loop, state.innings, state.battingTeam, state.bowlingTeam]
    );
  });
}

export async function initDatabase(): Promise<void> {
  await migrate();
  await seed();
  await ensureDemoState();
}

export async function closeDatabase(): Promise<void> {
  await pool.end();
}
