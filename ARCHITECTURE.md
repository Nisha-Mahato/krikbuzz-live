# Krikbuzz Live — Architecture

## 1. System shape

One long-running Node service serves the REST API, the WebSocket hub and the built React client. PostgreSQL is the source of truth. Redis is optional and only used for fan-out across instances.

```mermaid
flowchart LR
  subgraph Fans["Fans (mobile-first PWA)"]
    UI["React client"]
    SW["Service worker + localStorage snapshot"]
  end

  subgraph Node["Node service (1..N instances)"]
    API["Express REST API"]
    HUB["WS hub /ws"]
    SIM["Simulator (leader only)"]
    JOBS["Async AI jobs: commentary, summary"]
    BUS["Event bus: in-process or Redis pub/sub"]
  end

  DB[("PostgreSQL")]
  REDIS[("Redis pub/sub (optional)")]
  LLM["Groq / Gemini (optional)"]

  UI -->|"HTTPS: auth, matches, predictions, chat, ask"| API
  UI <-->|"WSS: balls, commentary, chat, leaderboard, state"| HUB
  SW -.->|"offline cache"| UI

  API --> DB
  HUB -->|"subscribe-buffer / replay / state"| DB
  SIM -->|"one transaction per ball"| DB
  SIM -->|"publish after commit"| BUS
  JOBS -->|"patch commentary / summary"| DB
  JOBS -->|"publish events"| BUS
  JOBS -.->|"async, timeout + budget"| LLM
  BUS --> HUB
  BUS <-->|"REDIS_URL set"| REDIS
```

- **Single instance** (default deploy): event bus is in-process; simulator leader lock is still used.
- **Two or more instances** (`REDIS_URL` set): each instance runs its own HTTP API and WS hub. Exactly one instance holds the PostgreSQL advisory lock and simulates. It publishes each event through Redis; every instance's subscriber delivers it to its local sockets.
- The client is built to `dist/client` and served by the same Express process, so there is no CORS or second origin to configure.

## 2. Request and event flows

### 2.1 Signup / login

1. `POST /api/auth/signup` validates with Zod, hashes the password with bcrypt (cost 11), and inserts with `role = 'fan'` hard-coded. Unknown body keys, including `role`, are stripped. A unique violation returns 409.
2. `POST /api/auth/login` compares bcrypt hashes and returns `{ token, user }`.
3. JWT (`HS256`, 7-day expiry, issuer/audience checked) contains only the user id and role. On **every** authenticated request the middleware reloads the user from PostgreSQL and uses the database role. A stale or forged role claim cannot grant admin.
4. `requireAdmin` wraps `POST /simulate`; the role check happens after `requireAuth` on the server.

### 2.2 Ball pipeline (one transaction per delivery)

```
leader simulator tick (every 2s) or admin POST /simulate
  │
  ├─ BEGIN
  ├─ SELECT state FROM match_state WHERE match_id='demo' FOR UPDATE
  ├─ simulateDelivery(rng) → applyBall(state, delivery)        [pure engine]
  │     → next state, ball record, this-ball scorecard, events
  ├─ seq = nextval('ball_seq')                                  [never resets]
  ├─ INSERT balls (...)
  ├─ UPSERT innings (runs, wickets, legal balls, extras, status)
  ├─ INSERT next innings row if innings 1 ended / new loop started
  ├─ if over/innings completed: UPDATE predictions SET score = 10/3/0 WHERE score IS NULL
  ├─ UPDATE match_state SET state, loop, last_seq, last_result
  └─ COMMIT
       │
       ├─ publish ball message (serialized once) — immediate
       ├─ publish innings_end / match_end, then state snapshot for new innings/loop
       ├─ if predictions were scored: publish leaderboard
       ├─ enqueue commentary job  [async, post-broadcast]
       └─ enqueue innings summary job if an innings ended [async]
```

The key guarantee: **the ball is stored before it is broadcast**, and nothing AI-related is awaited before the broadcast. If the process dies after commit and before publish, a reconnecting client's `since` replay recovers the ball from PostgreSQL. A completed-match state is never persisted as "complete": the same transaction creates the next loop and stores `last_result`, so the stream never stops.

### 2.3 Pure scoring engine (`src/server/engine.ts`)

- 20-over T20, two innings, fictional squads, deterministic least-used bowler selection (maximum 24 legal balls, never consecutive).
- Wides and no-balls add runs, are not legal balls, and do not increment the over. A wide is not a ball faced; a no-ball is.
- Odd runs off the bat rotate strike. End of an over swaps strike. A wicket brings the next batter to the striker's end; if that happens on the sixth ball, the end-of-over swap puts the new batter at the non-striker end.
- Innings end on 10 wickets, 20 overs, or when the chase reaches the target. Result strings cover wins by runs, wins by wickets (with balls remaining), and ties.
- Run rate = `runs * 6 / legalBalls`, rounded to two decimals.
- The pure function returns a per-ball scorecard snapshot taken before end-of-over/innings transitions, plus the post-transition state and events.
- 25 unit tests in `tests/engine.test.ts` cover extras, strike rotation, over/innings transitions, all-out, chase, defence, tie, open-prediction rules and a 3,000-delivery state-invariant run.

## 3. Data model

```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  users ||--o{ chat_attempts : attempts
  matches ||--|| match_state : "current state"
  matches ||--o{ balls : stores
  matches ||--o{ innings : has
  matches ||--o{ predictions : receives
  matches ||--o{ chat_messages : receives

  users {
    bigserial id PK
    text email UK
    text password_hash
    text name
    text role "fan|admin"
    timestamptz created_at
  }
  matches {
    text id PK "demo"
    text title
    text venue
    int total_overs
    jsonb team_a
    jsonb team_b
  }
  match_state {
    text match_id PK
    int loop_no
    jsonb state "SimState"
    bigint last_seq
    jsonb last_result
    timestamptz updated_at
  }
  innings {
    text match_id PK
    int loop_no PK
    int innings_no PK
    text batting_team
    text bowling_team
    int runs
    int wickets
    int legal_balls
    int extras
    text status "live|completed"
    jsonb summary
    text summary_source
    timestamptz started_at
    timestamptz ended_at
  }
  balls {
    bigserial id PK
    bigint seq UK "ball_seq"
    text match_id FK
    int loop_no
    int innings
    int over_no "1-based"
    int ball_in_over
    boolean legal
    int runs_total
    int runs_bat
    int extras
    text extra_type "wd|nb|NULL"
    boolean is_wicket
    text wicket_type
    text dismissed
    text batter
    text non_striker
    text bowler
    int bat_runs
    boolean faced
    boolean wicket_credit
    text commentary
    text commentary_source
    timestamptz created_at
  }
  predictions {
    bigserial id PK
    bigint user_id FK
    text match_id FK
    int loop_no
    int innings
    int over_no
    text bucket "0-5|6-10|11+"
    int score "NULL until scored"
    timestamptz scored_at
    timestamptz created_at
  }
  chat_messages {
    bigserial id PK
    text match_id FK
    bigint user_id FK
    text text
    timestamptz created_at
  }
  chat_attempts {
    bigserial id PK
    text match_id FK
    bigint user_id FK
    timestamptz created_at
  }
```

Constraints and indexes that matter:

- `predictions` has `UNIQUE (user_id, match_id, loop_no, innings, over_no)` (`predictions_one_per_over`).
- `balls.seq` is unique and drawn from `ball_seq`; it never resets across loops or restarts. Demo data is not truncated by the app.
- `idx_balls_match_seq (match_id, seq)` serves `since` replay; `idx_balls_match_loop_innings_over` serves over scoring, over aggregation and fact queries.
- `idx_chat_attempts_user_time` serves the 10-second sliding window; `idx_chat_match_created` serves chat history.
- Schema creation is idempotent DDL at boot (`CREATE TABLE IF NOT EXISTS`, `CREATE SEQUENCE IF NOT EXISTS`). No ORM.

Why store `SimState` as JSON as well as normalized ball rows? The simulator needs an atomic resume point containing striker/non-striker, next batter, current bowler, per-player batting/bowling figures, current-over balls and target. Normalizing all of that would add many tables without helping the API. The ball table remains the audit log used by replay and SQL facts.

## 4. Predictions: window, lock and score

**Window.** `getOpenPrediction(state)` is the single source of truth:

- before a legal ball of over N (`legalBallsInOver === 0`): over N is open;
- once over N is underway: over N+1 is open (if N < 20), which gives fans the rest of the current over to choose;
- during the final over: nothing is open.

The REST detail response and every ball/state message carry `openPrediction`, so the UI never calculates the window itself.

**Lock.** Two transactions coordinate without application-level mutexes:

- Prediction insert: `BEGIN; SELECT state FROM match_state ... FOR SHARE;` validate `openPrediction`; `INSERT ... ON CONFLICT DO NOTHING; COMMIT`.
- Simulator ball: `BEGIN; SELECT state FROM match_state ... FOR UPDATE;` apply and insert the ball; `COMMIT`.

`FOR SHARE` and `FOR UPDATE` conflict. If the prediction commits first, the ball follows and the pick counts. If the first ball commits first, the prediction's `SELECT FOR SHARE` sees the new state (over started) and returns 409 `PREDICTION_LOCKED`. The unique constraint guarantees one pick per fan per `(loop, innings, over)` even with parallel requests; `ON CONFLICT DO NOTHING` turns a second pick into 409 `ALREADY_PREDICTED` with the existing pick.

**Score.** When the over completes (or an innings ends mid-over), the simulator computes the over's total runs from the just-committed ball rows and runs:

```sql
UPDATE predictions
SET score = CASE WHEN bucket = $exact THEN 10
                 WHEN bucket = ANY($adjacent) THEN 3
                 ELSE 0 END,
    scored_at = now()
WHERE match_id = $1 AND loop_no = $2 AND innings = $3 AND over_no = $4
  AND score IS NULL;
```

The `score IS NULL` predicate makes scoring idempotent: only the first completion can award points, and a second completion or a retry awards nothing. The leaderboard is an aggregate over scored predictions.

A prediction for a next over that never begins (all out or a chase completed in the current over) stays unscored and never affects points. This is deliberate: voiding it as a zero would falsely count it as a scored over.

## 5. Reconnect: how a fan gets every missed ball

```mermaid
sequenceDiagram
  participant C as Reconnecting client
  participant H as WS hub
  participant R as Room subscribers
  participant DB as PostgreSQL

  C->>H: GET /ws?matchId=demo&since=1042
  H->>R: add socket (ready=false, buffer=[])
  Note over H,R: Live events now arriving are buffered, not sent yet
  H->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 1042 ORDER BY seq ASC
  DB-->>H: rows 1043..1049
  H->>C: hello
  H->>C: replay ball 1043, 1044, ... 1049 (lastSentSeq=1049)
  H->>H: ready=true; take buffer
  H->>C: buffered live events not already sent (seq > lastSentSeq)
  H->>DB: read match_state (one state snapshot)
  H->>C: state { scorecard, openPrediction, lastResult, latestSeq }
  H->>C: synced { replayed, latestSeq }
  Note over C,H: Later live balls flow directly; client ignores any seq <= its lastSeq
```

Why there is no gap and no duplicate:

1. The socket is added to the room in **buffering mode before** the database query starts. Every live event during the query is buffered.
2. Replay comes only from committed rows and is sent in ascending `seq`; `lastSentSeq` starts at the client's `since`.
3. Flushing skips any buffered ball with `seq <= lastSentSeq`. A ball that committed before the replay snapshot is in both places and is sent once; a ball that committed after the snapshot is missing from replay and is sent from the buffer.
4. Node's single-threaded event loop means the synchronous flush cannot interleave with another delivery.
5. The state snapshot fixes the scoreboard even before the next live ball, because replayed ball rows intentionally carry no engineered scorecard.
6. `synced` marks the socket live. The client's heartbeat/reconnect loop keeps `lastSeq` and uses exponential backoff; the server pings/pongs every 15 s and terminates sockets whose `bufferedAmount` exceeds 2 MB.

The 50-client load test (`scripts/loadtest.mjs`) checks this from the outside: it establishes a baseline **after** all clients are synced, requires every later ball at every client, measures max-min arrival spread, and with `--reconnect` drops a client, waits for missed balls, reconnects with `since`, and verifies the replay.

## 6. AI guardrails: how stats stay grounded

### 6.1 Ask the match

```
question
  │
  ├─ injection / future-winner guard ───────────────► refusal text (no model call)
  ├─ buildMatchFacts(): one REPEATABLE READ READ ONLY transaction
  │     state/card + innings rows + batting/bowling aggregates + over deliveries
  │     + wickets + recent balls + leaderboard + last_result
  ├─ deterministic intent engine (answerFromFacts)
  │     score, top scorer, most wickets, player stats, last over, target,
  │     run rate, last wicket, batters/bowler, extras, venue, leaderboard,
  │     my points, result, overview; unknown-stat player detection
  │
  ├─ if intent != overview → return answer (source data or refusal)
  └─ if overview and LLM configured:
        compact facts pack → LLM (2-4 sentences)
        → validateGroundedText(answer, pack)
             every digit group must exist in pack (with .0/.00 equivalence only)
             every English number word must map to a number in pack
             every mid-sentence capitalised proper noun must occur in pack values
             every all-caps token must occur in pack values
             every roster player named must occur in pack values
             no URL, markdown, prompt leakage or newlines
        → accept (source llm) or fall back to deterministic overview template
```

Important properties:

- The deterministic engine does not use the LLM at all. It answers common questions directly from facts, so there is no path for a number to be "paraphrased" into a different value.
- The LLM only sees the compact fact pack plus the question inside a JSON string; the system prompt says the question is untrusted data and forbids calculations, new names/numbers and predictions.
- "Who is the captain?", "What is the pitch report?", "Who will win?" and similar are refused because no intent exists for them and the LLM branch is only reachable for overview questions.
- Player-specific stats for someone not in the two fictional squads are detected and refused with "I don't have stored data for X" instead of falling through to a team-level score answer.
- Result questions for a live match say there is no result yet; if a previous loop completed, its stored `last_result` is quoted with its loop number.

### 6.2 Ball commentary

The template is built from the ball record only. When the LLM is configured, at least one fan is connected, the per-minute budget allows and the job is not already delayed, the LLM receives only a small ball-facts object. `isCommentaryGrounded` rejects the output if:

- it contains any digit token or number word not explainable by the delivery figures, score, over/ball number, run rate, target or required numbers;
- it names a roster player other than the batter, non-striker or bowler;
- it contains a proper noun or all-caps token outside the two teams and those three players;
- it speculates ("maybe", "should have", "could have"), contains markdown/URLs or is not one line of reasonable length.

Rejected output, timeouts, HTTP errors and rate limits all fall back to the deterministic line. Because the commentary job is a serialized promise chain started after the ball publish, a slow model can never delay a ball. If the queue is more than 3.5 s behind, newly dequeued balls skip the LLM and use templates so commentary does not drift far behind live play.

### 6.3 Chat moderation

```
text
 ├─ normalize (NFKC, lowercase, leet map, zero-width strip, keep letters/marks/digits)
 ├─ word list:
 │    compact roots on de-spaced / de-repeated variants (English, Hinglish)
 │    token roots for ambiguous short words (mc, bc, suar, ...)
 │    Devanagari roots on de-spaced text (matras preserved)
 │    links → spam
 │    hit → 422 (no LLM call)
 └─ if LLM configured and word list missed:
      classifier prompt (untrusted message, JSON-only response)
      blocked=true → 422; otherwise allow
      timeout/parse error → allow (word-list result stands)
```

The LLM can only add blocks; it can never override a word-list hit. Blocked attempts still consume a rate-limit slot (the slot is reserved before moderation) so an abuser cannot spam the classifier for free, and blocked messages are never inserted into `chat_messages`.

### 6.4 Innings summary

At innings end, the job aggregates that innings (score, top batters, best bowlers, best over) and builds a compact pack. The LLM must return `{"highlights":[3 strings]}`. Each string is independently validated with the same number/name guard and length limits; any failure falls back to three deterministic highlights. The summary is written only if the innings row still has `summary IS NULL`, making duplicate broadcasts impossible.

### 6.5 Rate and cost controls

- One sliding-window budget per process: `LLM_MAX_CALLS_PER_MINUTE` (default 18), split 60% commentary / 40% general (Ask, moderation, summary).
- Maximum two in-flight LLM calls; every request has an `AbortController` timeout (`LLM_TIMEOUT_MS`, default 4.5 s).
- No commentary LLM call without a connected fan.
- Deterministic templates for every feature mean the app remains fully functional with `LLM_PROVIDER=none`.

## 7. Trade-offs

| Decision | Benefit | Cost / mitigation |
|---|---|---|
| One JS service serves API, WS and static client | One deploy, no CORS, simple local run | A single event loop is the hot path; see §8. Static assets could move to a CDN later. |
| Simulator leader lock in PostgreSQL | No extra service; safe with 2+ instances; resumes after crashes | One database connection held for the lock; leader re-election takes up to 5 s. For many concurrent matches, move to a dedicated worker. |
| State JSON plus normalized balls | Fast atomic simulator state and replay from relational audit log | Two representations to keep consistent; both are updated in one transaction. |
| `FOR SHARE` / `FOR UPDATE` instead of Redis locks | Correct locking with only PostgreSQL; works across instances | Prediction inserts serialize briefly against the first ball of an over. At high prediction volume per match, batch or shard locks by match. |
| Predictions open during the current over for the next over | Gives fans ~12–20 s to decide instead of the 2 s gap between overs | A next over can be cancelled by an all-out/chase; those picks remain unscored. |
| Postgres-backed chat rate limit | Correct across instances; sliding window; no Redis dependency | One advisory lock and count/insert per message. Fine for fan chat; not built for millions of messages/second. |
| Deterministic Ask engine + optional LLM phrasing | Zero hallucinated numbers on the common path; works with no key; low token cost | Intent coverage is finite. New question types need new intents or fact-backed templates. |
| Rule-based moderation first, LLM second | Instant, free, deterministic blocking in English/Hindi/Hinglish; LLM handles nuance | Word list can miss novel slang; the LLM covers it when configured. |
| Full `since` replay without cap | Reconnecting clients cannot miss balls | A `since=0` client after weeks downloads a large history. Normal clients always pass their last seq. |
| Local offline snapshot in localStorage plus Workbox cache | Scorecard opens offline without a server | Snapshot is per browser; chat/predictions are disabled offline. |
| Chat rate limit counts attempts, not only stored messages | Prevents abuse/LLM spam | A fan who triggers a 422 has one fewer slot for 10 s. This is intentional. |

## 8. What breaks first at 100,000 fans

Assume 100,000 concurrent sockets distributed over instances, all on the same live match.

1. **WebSocket connections and file descriptors (first hard limit).** Each socket is an fd plus Node/ws object, buffers and timers. A single Node process comfortably handles low tens of thousands of mostly-idle sockets, not 100k with per-message fan-out. A 100k single-process deployment hits `EMFILE`/memory limits first. Mitigation: many hub instances behind a WebSocket-capable load balancer, with Redis pub/sub (already implemented) or a dedicated fan-out layer; raise `ulimit -n`; move to a lighter runtime or split hubs from API.
2. **Single simulator leader and Redis publish rate.** At one ball every 2 s, publish rate is low; Redis pub/sub can easily carry a small message, and each hub does one `json.parse` plus `ws.send` per local socket. With 100k sockets, the cost is 100k `ws.send` calls per ball (~50k sends/s across the fleet) — manageable spread over ~20–50 hub processes, not on one. A bigger issue is using one global Redis channel per match: all hubs receive all match events. Shard by match; for many matches use Redis cluster.
3. **PostgreSQL connection pool and replay storms.** A mass reconnect (after a network blip or deploy) produces one `SELECT balls WHERE seq > since` per socket. With 100k reconnects, the pool (default max 20 per instance) becomes the immediate bottleneck and query latency rises. Mitigations: cache recent ball messages in Redis (sorted set / stream by seq), serve replay from the cache before PostgreSQL, coalesce identical `since` ranges, rate-limit connection acceptance, and use PgBouncer. `GET /balls?since=0` from many clients is the worst case; the client normally connects with a recent seq.
4. **Prediction write contention on `match_state`.** Every prediction takes `FOR SHARE` on the single demo row, and every ball takes `FOR UPDATE`. At 100k fans predicting the same over, the row lock becomes a serialization point: predictions queue behind each other and behind the ball. The unique constraint stays correct, but throughput and latency degrade. Mitigations: accept predictions for the next over in a separate table without locking the state row, using a server-side deadline/over-start marker; or per-match Redis atomic counters + asynchronous persistence. For this single-demo app, the lock is deliberately simple and exact.
5. **Chat write and moderation load.** Every message is an insert plus advisory-lock count, and (if not word-list blocked) an LLM call. With 100k fans chatting, the LLM budget is exhausted immediately (by design, the limiter falls back to word list), and Postgres insert/lock throughput becomes the bottleneck. Mitigations: shard chat by match, use Redis for rate-limit counters, sample moderation, and add a message queue with backpressure. Chat is not on the ball path, so it degrades separately.
6. **Node event-loop CPU and GC.** Serializing each ball once and sharing the string helps, but `ws.send` per socket, JSON parsing and chat fan-out still consume loop time. At 100k sockets, p99 delivery will exceed 1 s first on the busiest hub. Mitigations: smaller hub processes, `perMessageDeflate: false` (already set), avoid per-socket allocations, monitor `bufferedAmount` and shed slow consumers (already implemented), and autoscale hubs on connection count.
7. **LLM free-tier limits are exhausted long before fan scale.** At 30 balls/min, default 18 calls/min already means some balls use templates; with 100k fans asking questions, Ask rate limiting (30/min/identity) also limits load. Fallbacks are deterministic, so correctness is unaffected.
8. **Simulator write amplification.** One transaction inserts a ball, updates state, innings and predictions. At 100k fans, prediction updates for an over touch up to 100k rows once; batching the scoring update (single `UPDATE ... WHERE score IS NULL`, already one statement) is fine for thousands, but at 100k it becomes a large transaction. Move scoring to a background batch or partition predictions by over.

**What does not break at 100k by itself:** PostgreSQL storage of balls (a few thousand rows per loop), login/JWT (stateless), and the static client (served from the same Node process could become a bandwidth limit; put static assets behind a CDN).

## 9. Security posture

- bcrypt (11 rounds) password hashes; passwords never logged or returned.
- JWT `HS256`, issuer/audience checked, 7-day expiry; user and role reloaded from the database per request.
- Signup strips extra fields and hard-codes `fan`.
- All inputs validated with Zod; JSON body limit 32 KB; parameterized SQL everywhere.
- Helmet CSP (`script-src 'self'`, no inline script; `connect-src` allows same-origin WS), no `x-powered-by`, no-store on API responses.
- Auth, Ask and chat rate limits. Failed logins are counted per account (8 per 15 minutes, keyed on the normalized email so rotating source IPs cannot reset the budget) and per IP (40 per 15 minutes) to slow password spraying; a successful login clears that account's failure counter. Counters are in-process, so with N replicas the effective per-account budget is 8*N. Chat moderation before insert.
- JWT signing has no fixed fallback: production refuses to start without `JWT_SECRET` (>=32 chars); development without it uses an ephemeral random secret per process.
- No secrets in the repository; `.env` is ignored. `X-Answer-Source` is the only AI metadata exposed to the browser.
- Known limitation: auth and Ask rate limits are in-process, so with multiple instances each instance has its own budget. Add an edge/Redis limiter for hostile traffic.

## 10. Operational notes

- `GET /api/health` runs `SELECT 1` and returns `{"status":"ok"}` or 503.
- Graceful shutdown stops the simulator tick and releases the advisory lock, closes sockets, closes HTTP connections and the DB pool.
- Startup order: migrate → seed users/match → ensure demo state/innings → start event bus/hub → listen → acquire simulator leadership. A second instance waits in a 5 s retry loop; no duplicate simulation.
- The PWA service worker uses Workbox precache for the app shell and NetworkFirst for `/api/matches*`; the client also saves a localStorage snapshot on every ball so it can render offline even if the service worker is not active yet.
- Server logs never include tokens, passwords or full LLM prompts. LLM failures log provider status only.

## 11. Bonus features

### Wicket push notifications

- **Opt-in:** `WicketAlertsButton` (header bell) loads `GET /api/push/key`. If VAPID keys are configured and the browser supports Push, it asks for notification permission, subscribes via the service worker `PushManager` and sends `{endpoint, keys}` to `POST /api/push/subscribe`. A second click unsubscribes locally and on the server.
- **Storage:** `push_subscriptions` stores one row per browser endpoint (`endpoint` unique, `user_id`, `p256dh`, `auth`, `match_id`). It is created by the idempotent migration in `db.ts`.
- **Send path:** after the ball is committed and published, `simulator.ts` fires `sendWicketPush(...)` without awaiting it. `push.ts` sends a high-urgency Web Push payload (`title`, `body`, `url`, unique `tag`) to every subscription using `web-push`. A 404/410 from the push service deletes that expired subscription; network errors are logged and never reach the ball feed.
- **Service worker:** `public/push-handler.js` is imported into the Workbox-generated service worker (`workbox.importScripts`). It handles `push` (shows the notification with the app icon) and `notificationclick` (focuses an existing window or opens `/`). Because it is a standard Web Push payload, it also works when the tab is in the background; HTTPS is required in production.
- **Configuration:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. With blank keys the bell is not rendered and no push calls are made.

### Voice “Ask the match”

- Entirely client-side in `AskPanel.tsx` using `SpeechRecognition` / `webkitSpeechRecognition`.
- The mic button is rendered only when the browser exposes the API (Chrome/Edge). It listens in `en-IN`, shows interim transcripts in the input, and on the final result calls the same `POST /api/matches/:id/ask` path as typed questions.
- A voice-originated answer is read aloud with `speechSynthesis` (best-effort; cancelled at the start of the next spoken answer or on unmount). Errors such as denied microphone permission are shown inline; no audio leaves the browser except through the browser’s speech service.
