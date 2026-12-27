import type { NextFunction, Request, Response, Express } from 'express';
import { ZodError } from 'zod';
import { config } from './config';
import { query, withTransaction } from './db';
import {
  hashPassword,
  optionalAuth,
  requireAdmin,
  requireAuth,
  signToken,
  toPublicUser,
  verifyPassword
} from './auth';
import { getOpenPrediction, MATCH_INFO, scorecardFromState } from './engine';
import { MATCH_ID } from '../shared/types';
import {
  getBallsSince,
  getChatMessages,
  getLeaderboard,
  getMatchStateRecord,
  getMyPredictions
} from './repository';
import {
  askSchema,
  chatSchema,
  errorBody,
  firstIssue,
  loginSchema,
  parseSince,
  predictionSchema,
  signupSchema
} from './validation';
import { askMatch } from './ask';
import { moderateMessage } from './moderation';
import { pushConfigured, pushPublicKey, removePushSubscription, savePushSubscription, sendTestPush } from './push';
import type { RealtimeHub } from './hub';
import type { Simulator } from './simulator';
import type {
  Bucket,
  ChatMessage,
  ChatMessageEvent,
  LeaderboardEntry,
  MatchDetail,
  MatchInfo,
  PredictionRow,
  PublicUser,
  Role,
  TeamInfo
} from '../shared/types';

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;
const ah = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction): void => {
  void fn(req, res, next).catch(next);
};

interface UserRow {
  id: string | number;
  email: string;
  name: string;
  role: Role;
  password_hash?: string;
}

interface SlidingLimiter {
  hit(key: string): boolean;
  isLimited(key: string): boolean;
  reset(key: string): void;
}

function createLimiter(limit: number, windowMs: number): SlidingLimiter {
  const buckets = new Map<string, number[]>();
  let lastSweep = Date.now();

  const prune = (arr: number[], now: number): void => {
    while (arr.length > 0 && now - arr[0] >= windowMs) arr.shift();
  };

  const sweep = (now: number): void => {
    if (now - lastSweep <= windowMs) return;
    for (const [k, arr] of buckets) {
      prune(arr, now);
      if (arr.length === 0) buckets.delete(k);
    }
    lastSweep = now;
  };

  return {
    hit(key: string): boolean {
      const now = Date.now();
      sweep(now);
      const arr = buckets.get(key) ?? [];
      prune(arr, now);
      if (arr.length >= limit) {
        buckets.set(key, arr);
        return false;
      }
      arr.push(now);
      buckets.set(key, arr);
      return true;
    },
    isLimited(key: string): boolean {
      const now = Date.now();
      sweep(now);
      const arr = buckets.get(key);
      if (!arr) return false;
      prune(arr, now);
      if (arr.length === 0) buckets.delete(key);
      return arr.length >= limit;
    },
    reset(key: string): void {
      buckets.delete(key);
    }
  };
}

const signupLimiter = createLimiter(60, 10 * 60_000);
const askLimiter = createLimiter(config.askRateLimitPerMinute, 60_000);
// Brute-force protection: failed logins only, cleared on a successful login for that account.
const loginAccountLimiter = createLimiter(8, 15 * 60_000);
const loginIpLimiter = createLimiter(40, 15 * 60_000);

function clientKey(req: Request): string {
  return req.user ? `u:${req.user.id}` : `ip:${req.ip ?? 'unknown'}`;
}

function requireKnownMatch(req: Request, res: Response): boolean {
  if (req.params.id !== MATCH_ID) {
    res.status(404).json(errorBody('Match not found'));
    return false;
  }
  return true;
}

function publicMatch(): MatchInfo {
  return MATCH_INFO;
}

async function fullMatchDetail(req: Request): Promise<MatchDetail | null> {
  const record = await getMatchStateRecord(MATCH_ID);
  if (!record) return null;
  const now = new Date().toISOString();
  let myPredictions: PredictionRow[] = [];
  if (req.user) {
    myPredictions = await getMyPredictions(req.user.id, MATCH_ID, record.loopNo);
  }
  return {
    match: publicMatch(),
    loop: record.loopNo,
    scorecard: scorecardFromState(record.state, now, MATCH_ID),
    openPrediction: getOpenPrediction(record.state),
    latestSeq: record.lastSeq,
    lastResult: record.lastResult ? { loop: record.lastResult.loop, result: record.lastResult.result } : null,
    myPredictions,
    serverTime: now
  };
}

export function registerRoutes(app: Express, deps: { hub: RealtimeHub; simulator: Simulator }): void {
  const { hub, simulator } = deps;

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // -------------------------------------------------------------------------
  // Health
  // -------------------------------------------------------------------------
  app.get(
    '/api/health',
    ah(async (_req, res) => {
      try {
        await query('SELECT 1');
        res.status(200).json({ status: 'ok' });
      } catch (err) {
        console.error('[health] database check failed:', (err as Error).message);
        res.status(503).json({ status: 'error' });
      }
    })
  );

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------
  app.post(
    '/api/auth/signup',
    ah(async (req, res) => {
      if (!signupLimiter.hit(req.ip ?? 'unknown')) {
        res.status(429).json(errorBody('Too many sign-up attempts. Please try again later.'));
        return;
      }
      let input;
      try {
        // Unknown keys (including any attempted role escalation) are stripped by Zod's default object mode.
        input = signupSchema.parse(req.body ?? {});
      } catch (err) {
        if (err instanceof ZodError) {
          res.status(400).json(errorBody(firstIssue(err), 'VALIDATION_ERROR'));
          return;
        }
        throw err;
      }
      const passwordHash = await hashPassword(input.password);
      try {
        const inserted = await query<UserRow>(
          `INSERT INTO users (email, password_hash, name, role)
           VALUES ($1, $2, $3, 'fan')
           RETURNING id, email, name, role`,
          [input.email, passwordHash, input.name]
        );
        const user: PublicUser = toPublicUser(inserted.rows[0]);
        res.status(201).json({ token: signToken(user), user });
      } catch (err) {
        const pgErr = err as { code?: string };
        if (pgErr.code === '23505') {
          res.status(409).json(errorBody('An account with this email already exists.'));
          return;
        }
        throw err;
      }
    })
  );

  app.post(
    '/api/auth/login',
    ah(async (req, res) => {
      let input;
      try {
        input = loginSchema.parse(req.body ?? {});
      } catch (err) {
        if (err instanceof ZodError) {
          res.status(400).json(errorBody(firstIssue(err), 'VALIDATION_ERROR'));
          return;
        }
        throw err;
      }
      // The account key is the normalized email only, so a rotating source IP cannot reset the
      // per-account failure budget. The IP key still throttles spraying across many accounts.
      const ipKey = `ip:${req.ip ?? 'unknown'}`;
      const accountKey = `acct:${input.email}`;
      if (loginAccountLimiter.isLimited(accountKey) || loginIpLimiter.isLimited(ipKey)) {
        res.setHeader('Retry-After', '900');
        res.status(429).json(errorBody('Too many failed login attempts. Please wait 15 minutes and try again.', 'LOGIN_RATE_LIMIT'));
        return;
      }

      const found = await query<UserRow>(
        'SELECT id, email, name, role, password_hash FROM users WHERE email = $1',
        [input.email]
      );
      const row = found.rows[0];
      const valid = row ? await verifyPassword(input.password, row.password_hash ?? '') : false;
      if (!row || !valid) {
        loginAccountLimiter.hit(accountKey);
        loginIpLimiter.hit(ipKey);
        res.status(401).json(errorBody('Invalid email or password.'));
        return;
      }
      loginAccountLimiter.reset(accountKey);
      const user: PublicUser = toPublicUser(row);
      res.status(200).json({ token: signToken(user), user });
    })
  );

  app.get(
    '/api/auth/me',
    requireAuth,
    ah(async (req, res) => {
      res.json({ user: req.user });
    })
  );

  // -------------------------------------------------------------------------
  // Matches
  // -------------------------------------------------------------------------
  app.get(
    '/api/matches',
    ah(async (_req, res) => {
      const record = await getMatchStateRecord(MATCH_ID);
      if (!record) {
        res.json([]);
        return;
      }
      const now = new Date().toISOString();
      const list = [
        {
          ...publicMatch(),
          loop: record.loopNo,
          scorecard: scorecardFromState(record.state, now, MATCH_ID),
          openPrediction: getOpenPrediction(record.state),
          latestSeq: record.lastSeq,
          lastResult: record.lastResult ?? null,
          simulatedIntervalMs: config.simIntervalMs
        }
      ];
      res.json(list);
    })
  );

  app.get(
    '/api/matches/:id',
    optionalAuth,
    ah(async (req, res) => {
      if (!requireKnownMatch(req, res)) return;
      const detail = await fullMatchDetail(req);
      if (!detail) {
        res.status(404).json(errorBody('Match not found'));
        return;
      }
      res.json(detail);
    })
  );

  app.get(
    '/api/matches/:id/balls',
    ah(async (req, res) => {
      if (!requireKnownMatch(req, res)) return;
      const rawSince = req.query.since;
      const since = rawSince === undefined ? 0 : parseSince(rawSince);
      if (since === null) {
        res.status(400).json(errorBody('since must be a non-negative integer.', 'VALIDATION_ERROR'));
        return;
      }
      const balls = await getBallsSince(MATCH_ID, since);
      res.json({ balls });
    })
  );

  // -------------------------------------------------------------------------
  // Predictions & leaderboard
  // -------------------------------------------------------------------------
  app.post(
    '/api/matches/:id/predictions',
    requireAuth,
    ah(async (req, res) => {
      if (!requireKnownMatch(req, res)) return;
      let input;
      try {
        input = predictionSchema.parse(req.body ?? {});
      } catch (err) {
        if (err instanceof ZodError) {
          res.status(400).json(errorBody(firstIssue(err), 'VALIDATION_ERROR'));
          return;
        }
        throw err;
      }
      const user = req.user as PublicUser;

      type Outcome =
        | { kind: 'created'; prediction: PredictionRow }
        | { kind: 'duplicate'; existing: PredictionRow | null }
        | { kind: 'locked'; open: ReturnType<typeof getOpenPrediction> }
        | { kind: 'not_found' };

      // FOR SHARE blocks the simulator's FOR UPDATE state transition for the first ball of the over
      // until this insert commits. Either the prediction is in before the ball is stored, or the ball
      // commits first and the lock check below rejects the prediction.
      const outcome = await withTransaction<Outcome>(async (client) => {
        const stateRes = await client.query<{ state: Parameters<typeof getOpenPrediction>[0] }>(
          'SELECT state FROM match_state WHERE match_id = $1 FOR SHARE',
          [MATCH_ID]
        );
        if (!stateRes.rows[0]) return { kind: 'not_found' };
        const state = stateRes.rows[0].state;
        const open = getOpenPrediction(state);
        if (
          state.status === 'match_complete' ||
          !open ||
          open.loop !== state.loop ||
          open.innings !== input.innings ||
          open.over !== input.over
        ) {
          return { kind: 'locked', open };
        }
        const inserted = await client.query(
          `INSERT INTO predictions (user_id, match_id, loop_no, innings, over_no, bucket)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (user_id, match_id, loop_no, innings, over_no) DO NOTHING
           RETURNING id, loop_no, innings, over_no, bucket, score, created_at`,
          [user.id, MATCH_ID, open.loop, input.innings, input.over, input.bucket]
        );
        if (inserted.rowCount && inserted.rows[0]) {
          const r = inserted.rows[0];
          return {
            kind: 'created',
            prediction: {
              id: Number(r.id),
              loop: r.loop_no,
              innings: r.innings,
              over: r.over_no,
              bucket: r.bucket as Bucket,
              score: (r.score as number | null) ?? null,
              createdAt: new Date(r.created_at as string | Date).toISOString()
            }
          };
        }
        const existing = await client.query(
          `SELECT id, loop_no, innings, over_no, bucket, score, created_at
           FROM predictions WHERE user_id = $1 AND match_id = $2 AND loop_no = $3 AND innings = $4 AND over_no = $5`,
          [user.id, MATCH_ID, open.loop, input.innings, input.over]
        );
        const e = existing.rows[0];
        return {
          kind: 'duplicate',
          existing: e
            ? {
                id: Number(e.id),
                loop: e.loop_no,
                innings: e.innings,
                over: e.over_no,
                bucket: e.bucket as Bucket,
                score: (e.score as number | null) ?? null,
                createdAt: new Date(e.created_at as string | Date).toISOString()
              }
            : null
        };
      });

      if (outcome.kind === 'not_found') {
        res.status(404).json(errorBody('Match not found'));
        return;
      }
      if (outcome.kind === 'locked') {
        res.status(409).json({
          error: 'Predictions are locked for that over. You can only predict the next open over.',
          code: 'PREDICTION_LOCKED',
          openPrediction: outcome.open
        });
        return;
      }
      if (outcome.kind === 'duplicate') {
        res.status(409).json({
          error: 'You already made a prediction for this over.',
          code: 'ALREADY_PREDICTED',
          existing: outcome.existing
        });
        return;
      }
      res.status(201).json({ prediction: outcome.prediction });
    })
  );

  app.get(
    '/api/matches/:id/leaderboard',
    ah(async (req, res) => {
      if (!requireKnownMatch(req, res)) return;
      const leaderboard: LeaderboardEntry[] = await getLeaderboard(MATCH_ID);
      res.json(leaderboard);
    })
  );

  // -------------------------------------------------------------------------
  // Fan chat
  // -------------------------------------------------------------------------
  app.get(
    '/api/matches/:id/chat',
    ah(async (req, res) => {
      if (!requireKnownMatch(req, res)) return;
      const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 60;
      const limit = Number.isFinite(rawLimit) ? rawLimit : 60;
      const messages = await getChatMessages(MATCH_ID, limit);
      res.json(messages);
    })
  );

  app.post(
    '/api/matches/:id/chat',
    requireAuth,
    ah(async (req, res) => {
      if (!requireKnownMatch(req, res)) return;
      let input;
      try {
        input = chatSchema.parse(req.body ?? {});
      } catch (err) {
        if (err instanceof ZodError) {
          res.status(400).json(errorBody(firstIssue(err), 'VALIDATION_ERROR'));
          return;
        }
        throw err;
      }
      const user = req.user as PublicUser;

      // Sliding-window rate limit: 5 attempts per 10 seconds per user+match, serialized in Postgres.
      const reservation = await withTransaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`chat:${user.id}:${MATCH_ID}`]);
        await client.query(
          "DELETE FROM chat_attempts WHERE user_id = $1 AND match_id = $2 AND created_at < now() - interval '1 day'",
          [user.id, MATCH_ID]
        );
        const countRes = await client.query<{ c: number }>(
          `SELECT COUNT(*)::int AS c FROM chat_attempts
           WHERE user_id = $1 AND match_id = $2 AND created_at > now() - ($3::int * interval '1 millisecond')`,
          [user.id, MATCH_ID, config.chatWindowMs]
        );
        if ((countRes.rows[0]?.c ?? 0) >= config.chatMaxMessages) return { allowed: false };
        await client.query('INSERT INTO chat_attempts (user_id, match_id) VALUES ($1, $2)', [user.id, MATCH_ID]);
        return { allowed: true };
      });

      if (!reservation.allowed) {
        res.setHeader('Retry-After', '10');
        res.status(429).json(errorBody('Slow down — maximum 5 messages every 10 seconds.', 'CHAT_RATE_LIMIT'));
        return;
      }

      const moderation = await moderateMessage(input.text);
      if (moderation.blocked) {
        res.status(422).json(errorBody('That message was blocked by moderation. Keep it respectful.', 'MODERATION_BLOCKED'));
        return;
      }

      const inserted = await query<{ id: string; created_at: string }>(
        'INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, created_at',
        [MATCH_ID, user.id, input.text]
      );
      const message: ChatMessage = {
        id: Number(inserted.rows[0].id),
        matchId: MATCH_ID,
        user: { id: user.id, name: user.name },
        text: input.text,
        createdAt: new Date(inserted.rows[0].created_at).toISOString()
      };
      const event: ChatMessageEvent = { type: 'chat', matchId: MATCH_ID, message };
      await hub.publish(MATCH_ID, event);
      res.status(201).json({ message });
    })
  );

  // -------------------------------------------------------------------------
  // Ask the match
  // -------------------------------------------------------------------------
  app.post(
    '/api/matches/:id/ask',
    optionalAuth,
    ah(async (req, res) => {
      if (!requireKnownMatch(req, res)) return;
      let input;
      try {
        input = askSchema.parse(req.body ?? {});
      } catch (err) {
        if (err instanceof ZodError) {
          res.status(400).json(errorBody(firstIssue(err), 'VALIDATION_ERROR'));
          return;
        }
        throw err;
      }
      if (!askLimiter.hit(clientKey(req))) {
        res.status(429).json(errorBody('Too many questions. Please wait a moment and try again.', 'ASK_RATE_LIMIT'));
        return;
      }
      const result = await askMatch(input.question, req.user?.id ?? null);
      res.setHeader('X-Answer-Source', result.source);
      res.json({ answer: result.answer });
    })
  );

  // -------------------------------------------------------------------------
  // Wicket push notifications (Web Push / VAPID)
  // -------------------------------------------------------------------------
  app.get('/api/push/key', (_req, res) => {
    res.json({ enabled: pushConfigured(), publicKey: pushPublicKey() });
  });

  app.post(
    '/api/push/subscribe',
    requireAuth,
    ah(async (req, res) => {
      const body = (req.body ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
      const p256dh = typeof body.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
      const auth = typeof body.keys?.auth === 'string' ? body.keys.auth.trim() : '';
      if (!endpoint.startsWith('https://') || endpoint.length > 2000 || p256dh.length < 10 || p256dh.length > 500 || auth.length < 4 || auth.length > 200) {
        res.status(400).json(errorBody('Invalid push subscription.', 'VALIDATION_ERROR'));
        return;
      }
      await savePushSubscription(req.user!.id, { endpoint, keys: { p256dh, auth } });
      res.status(201).json({ ok: true });
    })
  );

  app.post(
    '/api/push/unsubscribe',
    requireAuth,
    ah(async (req, res) => {
      const endpoint = typeof (req.body as { endpoint?: unknown })?.endpoint === 'string' ? String((req.body as { endpoint: string }).endpoint) : '';
      if (!endpoint) {
        res.status(400).json(errorBody('endpoint is required.', 'VALIDATION_ERROR'));
        return;
      }
      await removePushSubscription(req.user!.id, endpoint);
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/push/test',
    requireAuth,
    requireAdmin,
    ah(async (_req, res) => {
      const result = await sendTestPush();
      res.json(result);
    })
  );

  // -------------------------------------------------------------------------
  // Admin-only simulator nudge
  // -------------------------------------------------------------------------
  app.post(
    '/api/matches/:id/simulate',
    requireAuth,
    requireAdmin,
    ah(async (req, res) => {
      if (!requireKnownMatch(req, res)) return;
      const result = await simulator.forceTick();
      res.json({ ball: result.ball });
    })
  );

  // Unknown API routes return JSON rather than the SPA shell.
  app.all('/api/*', (_req, res) => {
    res.status(404).json(errorBody('API route not found'));
  });
}

/** Final error handler. Must be registered after routes and static files. */
export function registerErrorHandler(app: Express): void {
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const anyErr = err as { type?: string; status?: number; message?: string };
    if (res.headersSent) return;
    if (anyErr?.type === 'entity.parse.failed') {
      res.status(400).json(errorBody('Invalid JSON body.', 'INVALID_JSON'));
      return;
    }
    if (anyErr?.type === 'entity.too.large') {
      res.status(413).json(errorBody('Request body is too large.', 'PAYLOAD_TOO_LARGE'));
      return;
    }
    console.error(`[api] ${req.method} ${req.originalUrl} failed:`, err);
    res.status(500).json(errorBody('Something went wrong on the server. Please try again.'));
  });
}
