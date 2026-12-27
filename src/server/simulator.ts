import { Client as PgClient } from 'pg';
import { config } from './config';
import { databaseSsl, query, withTransaction } from './db';
import {
  applyBall,
  bucketForRuns,
  getOpenPrediction,
  scoreSummary,
  scorecardFromState,
  simulateDelivery,
  startNextLoop
} from './engine';
import { BUCKETS, MATCH_ID } from '../shared/types';
import { getLeaderboard } from './repository';
import type { RealtimeHub } from './hub';
import {
  generateCommentary,
  liveBallForCommentary
} from './commentary';
import { generateInningsSummary } from './summary';
import { sendWicketPush } from './push';
import type {
  BallMessage,
  InningsEndEvent,
  InningsSummaryEvent,
  LeaderboardMessage,
  MatchEndEvent,
  OpenPrediction,
  Scorecard,
  SimState,
  StateMessage
} from '../shared/types';

const SIMULATOR_LOCK_KEY = 728_202_612;

type LastResult = { loop: number; result: string; innings: 1 | 2; firstInningsRuns: number | null };

export interface SimTickResult {
  seq: number;
  ball: BallMessage;
}

function log(...parts: unknown[]): void {
  console.log('[sim]', ...parts);
}

export class Simulator {
  private active = false;
  private stopping = false;
  private timer: NodeJS.Timeout | null = null;
  private leaderRetry: NodeJS.Timeout | null = null;
  private leaderClient: PgClient | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private commentaryChain: Promise<void> = Promise.resolve();
  private summaryChain: Promise<void> = Promise.resolve();
  private commentaryPending = 0;

  constructor(private readonly hub: RealtimeHub) {}

  get isActive(): boolean {
    return this.active;
  }

  async start(): Promise<void> {
    if (!config.simEnabled) {
      log('SIM_ENABLED=false; automatic simulator is off (admin /simulate still works)');
      return;
    }
    if (config.simulatorUseLeaderLock) {
      await this.tryAcquireLeadership();
    } else {
      this.active = true;
      log('simulator active (leader lock disabled)');
      this.scheduleFirstTick();
    }
  }

  private async tryAcquireLeadership(): Promise<void> {
    if (this.stopping) return;
    const client = new PgClient({ connectionString: config.databaseUrl, ssl: databaseSsl });
    try {
      await client.connect();
      const result = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [SIMULATOR_LOCK_KEY]);
      if (result.rows[0]?.ok) {
        this.leaderClient = client;
        client.on('error', (err) => {
          console.error('[sim] leader connection error:', err.message);
          this.onLeaderLost(client);
        });
        client.on('end', () => this.onLeaderLost(client));
        this.active = true;
        log(`acquired leader lock; simulator active (one ball every ${config.simIntervalMs}ms)`);
        this.scheduleFirstTick();
        return;
      }
      await client.end();
    } catch (err) {
      console.error('[sim] leader election failed:', (err as Error).message);
      try {
        await client.end();
      } catch {
        // already closed
      }
    }
    if (!this.stopping) {
      this.leaderRetry = setTimeout(() => void this.tryAcquireLeadership(), 5000);
      this.leaderRetry.unref();
    }
  }

  private onLeaderLost(client: PgClient): void {
    if (this.leaderClient !== client) return;
    this.leaderClient = null;
    this.active = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stopping) return;
    log('leader lock lost; pausing simulator and retrying');
    client.end().catch(() => undefined);
    this.leaderRetry = setTimeout(() => void this.tryAcquireLeadership(), 5000);
    this.leaderRetry.unref();
  }

  private scheduleFirstTick(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.autoTick(), 250);
    this.timer.unref();
  }

  private async autoTick(): Promise<void> {
    if (!this.active || this.stopping) return;
    try {
      await this.enqueue(() => this.runNextBall('timer'));
    } catch (err) {
      console.error('[sim] tick failed:', (err as Error).message);
    }
    if (this.active && !this.stopping) {
      this.timer = setTimeout(() => void this.autoTick(), config.simIntervalMs);
      this.timer.unref();
    }
  }

  /** Admin-triggered immediate delivery. Serialized with timer ticks and DB-row locked. */
  forceTick(): Promise<SimTickResult> {
    return this.enqueue(() => this.runNextBall('admin'));
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async runNextBall(trigger: 'timer' | 'admin'): Promise<SimTickResult> {
    const matchId = MATCH_ID;
    const rng = Math.random;

    const committed = await withTransaction(async (client) => {
      const stateRes = await client.query<{
        state: SimState;
        last_seq: string | number;
        last_result: LastResult | null;
      }>('SELECT state, last_seq, last_result FROM match_state WHERE match_id = $1 FOR UPDATE', [matchId]);
      const row = stateRes.rows[0];
      if (!row) throw new Error('Demo match state is missing');

      let state = row.state;
      // Defensive repair: completed states are normally replaced inside the same transaction.
      if (state.status === 'match_complete') {
        state = startNextLoop(state);
        await client.query(
          `INSERT INTO innings (match_id, loop_no, innings_no, batting_team, bowling_team, status)
           VALUES ($1, $2, 1, $3, $4, 'live') ON CONFLICT (match_id, loop_no, innings_no) DO NOTHING`,
          [matchId, state.loop, state.battingTeam, state.bowlingTeam]
        );
      }

      const { delivery, label } = simulateDelivery(rng);
      const applied = applyBall(state, delivery, matchId);
      const { state: postState, ball, events, scorecard } = applied;

      const seqRes = await client.query<{ seq: string }>("SELECT nextval('ball_seq')::text AS seq");
      const seq = Number(seqRes.rows[0].seq);
      const createdAt = new Date().toISOString();
      const faced = delivery.extraType !== 'wd';
      const wicketCredit = Boolean(delivery.wicket);

      await client.query(
        `INSERT INTO balls (
           seq, match_id, loop_no, innings, over_no, ball_in_over, legal, runs_total, runs_bat, extras,
           extra_type, is_wicket, wicket_type, dismissed, batter, non_striker, bowler, bat_runs, faced,
           wicket_credit, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::timestamptz)`,
        [
          seq,
          matchId,
          ball.loop,
          ball.innings,
          ball.over,
          ball.ballInOver,
          ball.legal,
          ball.runs,
          ball.batRuns,
          ball.extras,
          ball.extraType,
          ball.isWicket,
          ball.wicketType,
          ball.dismissed,
          ball.batter,
          ball.nonStriker,
          ball.bowler,
          ball.batRuns,
          faced,
          wicketCredit,
          createdAt
        ]
      );

      const inningsEnded = events.inningsEnded === ball.innings;
      await client.query(
        `INSERT INTO innings (match_id, loop_no, innings_no, batting_team, bowling_team, runs, wickets, legal_balls, extras, status, ended_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz)
         ON CONFLICT (match_id, loop_no, innings_no) DO UPDATE SET
           runs = EXCLUDED.runs, wickets = EXCLUDED.wickets, legal_balls = EXCLUDED.legal_balls,
           extras = EXCLUDED.extras, status = EXCLUDED.status, ended_at = EXCLUDED.ended_at`,
        [
          matchId,
          ball.loop,
          ball.innings,
          scorecard.battingTeam.id,
          scorecard.bowlingTeam.id,
          scorecard.runs,
          scorecard.wickets,
          scorecard.legalBalls,
          scorecard.extras,
          inningsEnded ? 'completed' : 'live',
          inningsEnded ? createdAt : null
        ]
      );

      let persistedState: SimState = postState;
      let lastResult: LastResult | null = row.last_result ?? null;
      let nextLoop: number | null = null;

      if (events.inningsEnded === 1 && !events.matchEnded) {
        await client.query(
          `INSERT INTO innings (match_id, loop_no, innings_no, batting_team, bowling_team, status)
           VALUES ($1,$2,2,$3,$4,'live') ON CONFLICT (match_id, loop_no, innings_no) DO NOTHING`,
          [matchId, ball.loop, postState.battingTeam, postState.bowlingTeam]
        );
      }

      if (events.matchEnded) {
        persistedState = startNextLoop(postState);
        nextLoop = persistedState.loop;
        lastResult = {
          loop: ball.loop,
          result: postState.result ?? 'Match complete',
          innings: 2,
          firstInningsRuns: postState.firstInningsRuns
        };
        await client.query(
          `INSERT INTO innings (match_id, loop_no, innings_no, batting_team, bowling_team, status)
           VALUES ($1,$2,1,$3,$4,'live') ON CONFLICT (match_id, loop_no, innings_no) DO NOTHING`,
          [matchId, persistedState.loop, persistedState.battingTeam, persistedState.bowlingTeam]
        );
      }

      await client.query(
        `UPDATE match_state
         SET state = $2, loop_no = $3, last_seq = $4, last_result = COALESCE($5::jsonb, last_result), updated_at = now()
         WHERE match_id = $1`,
        [matchId, JSON.stringify(persistedState), persistedState.loop, seq, lastResult ? JSON.stringify(lastResult) : null]
      );

      let scored: { loop: number; innings: number; over: number; runs: number; count: number } | null = null;
      if (events.completedOver) {
        const { innings: predInnings, over: predOver } = events.completedOver;
        const overRunsRes = await client.query<{ runs: number }>(
          `SELECT COALESCE(SUM(runs_total), 0)::int AS runs
           FROM balls WHERE match_id = $1 AND loop_no = $2 AND innings = $3 AND over_no = $4`,
          [matchId, ball.loop, predInnings, predOver]
        );
        const overRuns = overRunsRes.rows[0]?.runs ?? 0;
        const exact = bucketForRuns(overRuns);
        const exactIndex = BUCKETS.indexOf(exact);
        const adjacent = BUCKETS.filter((_, i) => Math.abs(i - exactIndex) === 1);
        const upd = await client.query(
          `UPDATE predictions
           SET score = CASE WHEN bucket = $5 THEN 10 WHEN bucket = ANY($6::text[]) THEN 3 ELSE 0 END,
               scored_at = now()
           WHERE match_id = $1 AND loop_no = $2 AND innings = $3 AND over_no = $4 AND score IS NULL`,
          [matchId, ball.loop, predInnings, predOver, exact, adjacent]
        );
        scored = { loop: ball.loop, innings: predInnings, over: predOver, runs: overRuns, count: upd.rowCount ?? 0 };
      }

      return {
        seq,
        createdAt,
        delivery,
        label,
        ball,
        events,
        scorecard,
        postState,
        persistedState,
        lastResult,
        nextLoop,
        scored,
        trigger
      };
    });

    const {
      seq,
      createdAt,
      delivery,
      label,
      ball,
      events,
      scorecard,
      postState,
      persistedState,
      lastResult,
      nextLoop,
      scored
    } = committed;
    const matchIdOut = MATCH_ID;
    const openPrediction: OpenPrediction | null = getOpenPrediction(persistedState);

    const ballMessage: BallMessage = {
      type: 'ball',
      seq,
      ...ball,
      matchId: matchIdOut,
      score: scoreSummary(scorecard),
      scorecard,
      openPrediction,
      createdAt,
      sentAt: new Date().toISOString()
    };

    // 1. Ball is published immediately after commit, before any AI work.
    await this.hub.publish(matchIdOut, JSON.stringify(ballMessage));

    // Wicket push notifications are fire-and-forget and never block the feed or AI work.
    if (ball.isWicket) {
      void sendWicketPush({
        seq,
        dismissed: ball.dismissed ?? ball.batter,
        wicketType: ball.wicketType ?? 'bowled',
        bowler: ball.bowler,
        battingTeamName: scorecard.battingTeam.name,
        battingTeamShort: scorecard.battingTeam.short,
        runs: scorecard.runs,
        wickets: scorecard.wickets,
        overs: scorecard.overs
      }).catch((err) => console.error('[push] wicket job failed:', (err as Error).message));
    }

    const sentAt = new Date().toISOString();

    // 2. End-of-innings / end-of-match events, followed by a state snapshot for the new innings/loop.
    if (events.inningsEnded === ball.innings) {
      if (events.matchEnded && postState.result) {
        const matchEnd: MatchEndEvent = {
          type: 'match_end',
          matchId: matchIdOut,
          loop: ball.loop,
          result: postState.result,
          scorecard,
          nextLoop: nextLoop ?? postState.loop + 1,
          createdAt: sentAt
        };
        await this.hub.publish(matchIdOut, matchEnd);
      } else if (events.inningsEnded === 1) {
        const inningsEnd: InningsEndEvent = {
          type: 'innings_end',
          matchId: matchIdOut,
          loop: ball.loop,
          innings: ball.innings,
          battingTeam: scorecard.battingTeam,
          bowlingTeam: scorecard.bowlingTeam,
          runs: scorecard.runs,
          wickets: scorecard.wickets,
          overs: scorecard.overs,
          target: postState.target,
          createdAt: sentAt
        };
        await this.hub.publish(matchIdOut, inningsEnd);
      }

      const nextScorecard: Scorecard = scorecardFromState(persistedState, sentAt, matchIdOut);
      const stateMessage: StateMessage = {
        type: 'state',
        matchId: matchIdOut,
        scorecard: nextScorecard,
        openPrediction,
        lastResult,
        latestSeq: seq,
        serverTime: sentAt
      };
      await this.hub.publish(matchIdOut, stateMessage);
    }

    // 3. Leaderboard changes only when predictions were actually scored for the completed over.
    if (scored && scored.count > 0) {
      const leaderboard = await getLeaderboard(matchIdOut);
      const lbMessage: LeaderboardMessage = {
        type: 'leaderboard',
        matchId: matchIdOut,
        leaderboard,
        scoredOver: { loop: scored.loop, innings: scored.innings, over: scored.over, runs: scored.runs },
        updatedAt: new Date().toISOString()
      };
      await this.hub.publish(matchIdOut, lbMessage);
    }

    // 4. AI work is strictly post-broadcast and asynchronous.
    this.scheduleCommentary(ballMessage);

    if (events.inningsEnded === ball.innings) {
      if (events.matchEnded) {
        this.scheduleSummary({
          matchId: matchIdOut,
          loop: ball.loop,
          innings: ball.innings,
          target: postState.target,
          result: postState.result
        });
      } else {
        this.scheduleSummary({
          matchId: matchIdOut,
          loop: ball.loop,
          innings: ball.innings,
          target: ball.innings === 2 ? postState.target : null
        });
      }
    }

    if (!config.isProduction || seq % 15 === 0) {
      log(
        `#${seq} (${committed.trigger}) L${ball.loop} I${ball.innings} ${ball.over}.${ball.ballInOver} ${ball.batter} ${label} -> ${scorecard.runs}/${scorecard.wickets} (${scorecard.overs})`
      );
    }

    return { seq, ball: ballMessage };
  }

  private scheduleCommentary(ballMessage: BallMessage): void {
    this.commentaryPending += 1;
    this.commentaryChain = this.commentaryChain.then(async () => {
      this.commentaryPending = Math.max(0, this.commentaryPending - 1);
      try {
        // If a slow provider has already delayed this ball by >3.5s, use the template rather than fall further behind.
        const ageMs = Date.now() - Date.parse(ballMessage.createdAt);
        const hasFans = this.hub.clientCount(ballMessage.matchId) > 0;
        const { ball, scorecard } = liveBallForCommentary(ballMessage);
        const result = await generateCommentary(ball, scorecard, hasFans && ageMs < 3500);
        await query('UPDATE balls SET commentary = $1, commentary_source = $2 WHERE match_id = $3 AND seq = $4', [
          result.text,
          result.source,
          ballMessage.matchId,
          ballMessage.seq
        ]);
        await this.hub.publish(ballMessage.matchId, {
          type: 'commentary',
          matchId: ballMessage.matchId,
          seq: ballMessage.seq,
          text: result.text,
          source: result.source,
          createdAt: new Date().toISOString()
        });
      } catch (err) {
        console.error('[sim] commentary job failed:', (err as Error).message);
      }
    });
  }

  private scheduleSummary(input: Parameters<typeof generateInningsSummary>[0]): void {
    this.summaryChain = this.summaryChain.then(async () => {
      try {
        const summary = await generateInningsSummary(input);
        if (!summary) return;
        const event: InningsSummaryEvent = {
          type: 'innings_summary',
          matchId: input.matchId,
          ...summary,
          createdAt: new Date().toISOString()
        };
        await this.hub.publish(input.matchId, event);
      } catch (err) {
        console.error('[sim] innings summary job failed:', (err as Error).message);
      }
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.active = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.leaderRetry) clearTimeout(this.leaderRetry);
    this.timer = null;
    this.leaderRetry = null;
    const client = this.leaderClient;
    this.leaderClient = null;
    if (client) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [SIMULATOR_LOCK_KEY]);
      } catch {
        // lock is released when the connection closes anyway
      }
      await client.end().catch(() => undefined);
    }
  }
}

export function logSimulatorConfig(): void {
  log(`interval=${config.simIntervalMs}ms leaderLock=${config.simulatorUseLeaderLock} bus=${config.redisUrl ? 'redis' : 'local'}`);
}
