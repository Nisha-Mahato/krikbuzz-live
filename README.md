# Krikbuzz Live

A real-time cricket match centre built for the Round 2 Full Stack brief: a mobile-first React client, an Express + `ws` API, PostgreSQL persistence, a restart-safe ball simulator for the always-live `demo` match, over predictions with a live leaderboard, AI-moderated fan chat, and an AI layer that is only allowed to speak from stored match data.

**Live URL:** _not yet deployed from this workspace — no hosting/GitHub credentials were available in the build environment. See [Deploy](#deploy). The app is fully built and running locally on port 8080._
**Repository:** _local Git repository in this workspace; add your remote and push._

---

## What it does

- **Live scoreboard** with runs, wickets, overs (legal balls only), run rate, target/required rate, batters, bowler, this-over strip and last wicket — updated on every delivery.
- **Ball-by-ball feed** with a grounded one-line read for each ball (AI when configured, deterministic template otherwise).
- **Predictions** for the next over's runs bucket (`0-5`, `6-10`, `11+`), locked server-side on the first ball, scored 10/3/0 after the over, with a live leaderboard.
- **Fan chat** with 5-messages-per-10-seconds rate limiting, real-time fan-out, and AI + word-list moderation (English, Hindi, Hinglish).
- **Ask the match** — deterministic, SQL-grounded answers about score, players, overs, wickets and leaderboard, plus guardrails against hallucination and prompt injection.
- **PWA** with an offline scorecard snapshot, installable manifest, and cached app shell.
- **AI innings summary** with three highlights when each innings ends, persisted on the innings row.
- **Admin-only simulator nudge** at `POST /api/matches/:id/simulate`.

## Stack

- TypeScript everywhere.
- React 18 + Vite + Tailwind CSS + lucide-react on the client.
- Node 22 + Express + `ws`, one long-running service serving API, WebSocket hub and built client.
- PostgreSQL (`pg`) for users, balls, predictions, chat, innings and simulator state.
- Redis pub/sub optional for multi-instance WebSocket fan-out; PostgreSQL advisory locks elect one simulator leader.
- Groq or Gemini via env, with strict timeouts, a per-minute call budget, and non-AI fallbacks for every feature.

## Feature status

| Item | Status | How it is verified |
|---|---|---|
| M1 Auth and roles | Done | bcrypt hashes, JWT, server-side role checks, seeded fan/admin; signup ignores a supplied `role`. Contract checks: 11 auth checks. |
| M2 Live feed and data model | Done | Every ball persisted with monotonic `seq`; correct runs/wickets/legal balls/run rate. 25 engine unit tests. |
| M3 Realtime + reconnect | Done | WS fan-out, replay `since`, dedupe, state snapshot; contract reconnect checks; 50-client load test. |
| M4 Predictions + leaderboard | Done | Server window logic, `FOR SHARE`/`FOR UPDATE` locking, unique constraint, idempotent per-over scoring, live leaderboard. Contract test completes an over and verifies 10/3/0. |
| M5 Fan chat | Done | Realtime WS fan-out; sliding-window rate limit (429); AI moderation cascade with multilingual word list (422). 56 moderation tests + contract checks. |
| M6 AI | Done | Async commentary after broadcast, templates on timeout/limit; grounded Ask engine; validator + fallbacks. Wiring verified against a fake Groq-compatible server; no real API key was available. |
| M7 Product quality | Done | Mobile-first UI, bottom navigation, loading/empty/error states, focus rings, labels, `aria-live` score, auth dialog focus trap, offline snapshot. Browser QA passed desktop + mobile with minor issues fixed. |
| G1 Redis pub/sub | Done | Two app instances on :8080/:8081 with Redis; 25 clients each; every ball delivered to all 50. |
| G2 AI innings summary | Done | Innings-end job writes/broadcasts exactly 3 validated highlights; template fallback. Verified end-to-end with fake LLM. |
| Bonus: offline PWA scorecard | Done | Service worker + manifest + localStorage snapshot of scorecard and last 20 balls. |
| Bonus: push notifications for wickets | Not built | Listed as a next step; not claimed. |

## Quick start (local)

Requirements: Node 20+ (tested on 22), PostgreSQL 14+ (tested on 14). Redis is optional.

```bash
cp .env.example .env
# edit .env — generate a secret with: openssl rand -hex 32

# 1. Create a local database (example)
createdb krikbuzz

# 2. Install and run in development (API :8080 + Vite :5173)
npm install
npm run dev
# open http://localhost:5173

# Or run a production-style build with one service on :8080
npm run build
npm start
# open http://localhost:8080
```

On boot the service runs idempotent migrations, seeds the admin and fan accounts from env, creates the `demo` match if missing, and resumes the simulator from persisted state.

### Test logins

| Role | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.dev` | `Fan@12345` |
| Admin | `admin@krikbuzz.dev` | `Admin@12345` |

Override these with `FAN_EMAIL`, `FAN_PASSWORD`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` in `.env`. Change them for a public deployment. There are no credentials committed to the repo; `.env` is ignored and `.env.example` contains placeholders.

## Environment

Copy `.env.example` to `.env`. The important variables:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. Add `?sslmode=require` for managed hosts. |
| `JWT_SECRET` | At least 32 characters; required in production. |
| `PORT` | HTTP port (default `8080`). |
| `ADMIN_*`, `FAN_*` | Seeded accounts (upserted on boot). |
| `SIM_ENABLED`, `SIM_INTERVAL_MS` | Simulator switch and ball interval (default 2000 ms). |
| `SIM_LEADER_LOCK` | PostgreSQL advisory-lock leader election so only one instance simulates. Set `false` for a single-instance deployment if desired. |
| `REDIS_URL` | Optional. When set, ball/event fan-out goes through Redis pub/sub so multiple instances serve their own sockets. |
| `LLM_PROVIDER` | `groq`, `gemini` or `none`. Blank auto-detects from whichever key is set. |
| `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_BASE_URL` | Groq OpenAI-compatible endpoint. |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_BASE_URL` | Gemini generateContent endpoint. |
| `LLM_MAX_CALLS_PER_MINUTE` | Global in-process budget; 60% reserved for commentary, 40% for Ask/moderation/summary. Default 18. |
| `LLM_TIMEOUT_MS` | Per-call timeout (default 4500 ms). |
| `LLM_*_ENABLED` | Per-feature switches. |
| `TRUST_PROXY` | Set `true` behind one reverse proxy so Express sees client IPs for auth rate limiting. |

No secrets are sent to the client. The browser only receives the public `X-Answer-Source` header on Ask responses.

## API contract

All JSON. Bearer auth is `Authorization: Bearer <token>`. Errors are `{ "error": "..." }` with optional `code`.

| Method & path | Auth | Request → response |
|---|---|---|
| `GET /api/health` | — | `200 {"status":"ok"}` (503 `{"status":"error"}` if DB is unreachable) |
| `POST /api/auth/signup` | — | `{email,password,name}` → `201 {"token":"...","user":{id,email,name,role}}`; `role` is always `fan`; extra fields are stripped |
| `POST /api/auth/login` | — | `{email,password}` → `200 {"token":"...","user":{...}}` |
| `GET /api/auth/me` | Bearer | `200 {"user":{...}}` |
| `GET /api/matches` | — | `200` array of match cards (`id`, teams, `loop`, `scorecard`, `openPrediction`, `latestSeq`, `lastResult`) |
| `GET /api/matches/:id` | optional | `{match, loop, scorecard, openPrediction, latestSeq, lastResult, myPredictions, serverTime}` |
| `GET /api/matches/:id/balls?since=<seq>` | — | `{"balls":[...]}` every ball with `seq > since`, ascending. Omitted `since` means `0`; invalid → 400 |
| `WS /ws?matchId=<id>&since=<seq>` | — | Ball messages: `{"type":"ball","seq":<int>,...}`. Omitted `since` = live only; supplied `since` = replay all later balls, then live |
| `POST /api/matches/:id/predictions` | Bearer | `{innings,over,bucket}` (`over` 1–20, `bucket` one of `0-5`,`6-10`,`11+`) → `201 {"prediction":{...}}`; locked `409`, duplicate `409`, bad input `400` |
| `GET /api/matches/:id/leaderboard` | — | `200` array of `{rank,userId,name,points,exactHits,adjacentHits,scoredPredictions}` sorted by points |
| `GET /api/matches/:id/chat?limit=` | — | `200` array of `{id,user:{id,name},text,createdAt}` (oldest → newest) |
| `POST /api/matches/:id/chat` | Bearer | `{text}` (1–280 chars) → `201 {"message":{...}}`; rate limited `429`; moderation `422` |
| `POST /api/matches/:id/ask` | optional | `{question}` → `{"answer":"..."}`. Response header `X-Answer-Source: data\|template\|llm\|refusal` |
| `POST /api/matches/:id/simulate` | Bearer admin | Bowls the next demo ball immediately and broadcasts it → `200 {"ball":{...}}`; fan `403`, anonymous `401` |

Match IDs other than `demo` return 404. Prediction `over` numbers are **1-based** everywhere (`over: 1` is the first over).

### Prediction window rules

- Before the first ball of an over, that over is open.
- Once an over is underway, the **next** over is open and locks on its first delivery. This gives fans the length of an over to predict instead of a two-second gap.
- During the final over of an innings nothing further is open.
- The server enforces all of this. `POST /predictions` locks the match-state row `FOR SHARE`; the simulator takes `FOR UPDATE` before the first ball, so a pick either commits before the ball or receives `409 PREDICTION_LOCKED`.
- A unique constraint on `(user_id, match_id, loop_no, innings, over_no)` prevents double picks even under concurrent requests.
- When an over completes (or an innings ends mid-over), all unscored predictions for that over are updated exactly once with `WHERE score IS NULL`: exact bucket 10, adjacent bucket 3, else 0.
- A prediction for a next over that never starts (for example, an all-out before that over begins) remains unscored and does not affect points.

### WebSocket events

Every message is JSON with a top-level `type`.

| Type | When | Notes |
|---|---|---|
| `hello` | On connect | `latestSeq`, local `clients`, heartbeat interval |
| `ball` | Immediately after a ball is committed | Live balls include `score`, full `scorecard`, `openPrediction`, `createdAt`, `sentAt`; replayed balls are the stored ball rows without an engineered scorecard |
| `commentary` | After the async commentary job | `{type:"commentary", seq, text, source:"ai"\|"template"}` |
| `state` | Innings/loop transition, after reconnect replay | Fresh scorecard, open prediction, last result |
| `synced` | End of initial sync/replay | `replayed` count, `latestSeq`; sent after replay, buffered live events and the state snapshot |
| `leaderboard` | Over scored | Full leaderboard and `scoredOver` |
| `chat` | Allowed chat message | `{type:"chat", message:{...}}` |
| `innings_end` | Innings 1 ends | Score and target |
| `match_end` | Second innings ends | Result, final scorecard, next loop |
| `innings_summary` | After innings summary job | Three highlights, `source` |

Protocol details:

- The hub subscribes the socket and starts buffering live events **before** reading missed balls from PostgreSQL. Replay is sent in order; buffered live balls already covered by replay are skipped via `lastSentSeq`, so no duplicates and no gap. A `state` snapshot then fixes the scoreboard before `synced`.
- The server serializes each broadcast once and writes the same string to every ready socket. Sockets with more than 2 MB buffered are terminated. Heartbeat is ping/pong every 15 seconds.
- Client reconnect uses exponential backoff (0.5 s → 8 s, with jitter) and always passes its highest received `seq` as `since`. It ignores duplicate sequence numbers.

## Simulator

- Match id `demo`, 20 overs, two innings, fictional India and Australia squads, one ball every 2 seconds, looping forever.
- The loop alternates who bats first. `loop_no` increments each match; `seq` comes from a PostgreSQL sequence and never resets, even across loops or restarts.
- State (`SimState`) is stored as JSON in `match_state` and updated in the same transaction as the ball, innings row and prediction scoring. After a restart the simulator resumes mid-over with the same striker, bowler, scores and next ball number.
- Scoring rules: wides add 1 run and are not legal; no-balls add 1 extra plus any bat runs and are not legal; legal balls increment the over and total; odd bat runs rotate strike; end of over swaps strike and picks the least-used eligible bowler (maximum 4 overs, never consecutive); wickets bring the next batter in at the striker's end; innings end on 10 wickets, 20 overs or a successful chase.
- Run rate = `runs * 6 / legal balls`, rounded to two decimals.
- Only one instance simulates: a dedicated PostgreSQL session takes `pg_try_advisory_lock`. Other instances retry every 5 seconds and take over if the leader dies.

## AI design (short version)

**Commentary.** Ball is committed and broadcast first. A serialized background job calls the LLM only when a fan is connected, the provider is configured and the per-minute budget allows. It receives only that delivery's facts. Output is rejected if it adds a number, player or proper noun not in those facts, speculates, or is not one line. On timeout, rate limit, error or rejection, a deterministic template is stored and broadcast instead. If a slow call delays the queue by more than 3.5 seconds, later balls use templates.

**Ask the match.** Postgres facts are aggregated inside one `REPEATABLE READ READ ONLY` transaction. A deterministic intent engine answers from those facts — it does not need the LLM. "How is the match going?" overviews may optionally be phrased by the LLM from a compact fact pack. The answer is accepted only if every numeric token/number word and every proper noun exists in that pack and no roster player outside it is named; otherwise the deterministic template is returned. Questions about players not in the squads, the future, the captain, pitch reports or anything else not stored are refused. Prompt-injection patterns are refused before any model call.

**Moderation.** A normalized multilingual word list (leet, spacing, repeated letters, zero-width characters, Devanagari matras) blocks obvious abuse instantly. If an LLM is configured, everything the list does not catch is classified in context; the LLM can only add blocks, never unblock a word-list hit. If the LLM fails, the word-list result stands.

**Innings summary.** When an innings ends, a background job aggregates that innings, asks for exactly three highlights from facts only, validates each with the same numeric/name guard, falls back to templates, persists on the `innings` row and broadcasts `innings_summary`.

Free-tier discipline: one in-process sliding-window budget (`LLM_MAX_CALLS_PER_MINUTE`), 60% reserved for commentary; max two concurrent calls; hard timeout; no LLM call for commentary without connected fans; every feature has a fallback.

## Tests and load test

```bash
npm test                         # 109 unit tests (engine, moderation, Ask, commentary validation)
npm run test:contract            # live contract test against BASE_URL (default localhost:8080)
npm run loadtest                 # 50 WebSocket clients, every ball within 1s, optional --reconnect
BASE_URL=https://your-app npm run test:contract
BASE_URL=https://your-app npm run loadtest -- --clients 50 --balls 6 --reconnect
```

### Results from this workspace (2026-12-27, local build)

- **Unit tests:** 109 passed / 109 (`tests/engine.test.ts` 25, `tests/ask.test.ts` 28, `tests/moderation.test.ts` 56).
- **Contract test:** **57 / 57 checks passed** against `http://127.0.0.1:8080`. Covers health, signup/login/role escalation, duplicate signup, balls ordering, WS live message, reconnect replay with no duplicates, state snapshot, prediction creation/duplicate/lock, fan vs admin simulate, scoring 10/3/0 with over-run recalculation, no double scoring, leaderboard order, chat realtime/history/rate limit/moderation in English and Hinglish and Devanagari, grounded Ask, injection refusal, unsupported refusal, empty question.
- **50-client load test:** 50/50 clients delivered every observed ball (5 balls), **0 missing**, worst arrival spread **4 ms** (limit 1000 ms), worst same-host `sentAt → receive` **5 ms**. Reconnect test replayed `[795, 796]` in order — PASS.
- **Redis two-instance test:** instances on :8080 and :8081 with `REDIS_URL`, 25 clients on each; 3 balls delivered 50/50 each, cross-instance spread 1–2 ms; only one instance held the simulator lock.
- **AI wiring test (fake Groq-compatible server):** grounded commentary accepted and persisted as `ai`; grounded overview accepted with `X-Answer-Source: llm`; invented `99`/`Virat Kohli` rejected → `template`; non-word-list abuse blocked by LLM (`422`); clean message allowed; AI innings summary with 3 highlights broadcast.
- **Real-provider call:** not executed here because no Groq/Gemini key was available. The request/response paths were exercised against a fake server speaking the Groq chat-completions shape; Gemini uses the same `callLlm` boundary and has template fallbacks.

These results are local; re-run the contract and load scripts against your deployed URL before submitting.

### AI usage log

- **Build:** Code, tests, UI design and documentation were produced with an AI coding assistant from the brief and the constraints in this task. Every file is readable TypeScript/React/SQL; no generated minified source is checked in.
- **Runtime AI:** Optional Groq or Gemini for commentary wording, chat moderation, overview phrasing and innings summaries. The product never depends on an LLM being available: 109 unit tests and the full contract suite pass with `LLM_PROVIDER=none`.
- **Verification:** A fake OpenAI-compatible server was used to test the real HTTP provider path end to end (see results). It is not committed. No real provider key or paid tier was used in this workspace.
- **No secrets:** `.env` is ignored; `.env.example` holds placeholders only. The local `.env` uses generated development values and local DB credentials.

## Deploy

The service must be long-running: it owns WebSockets and the simulator. Do not deploy the API to a serverless platform. A single Docker image serves API, `/ws` and the built client.

### Option A — Docker Compose (anything that runs Docker)

```bash
cp .env.example .env    # set JWT_SECRET (>=32 chars), test-login passwords, optional LLM keys
docker compose up -d --build
# app on http://localhost:8080, Postgres + Redis in containers
```

For two app instances, start a second container of the same image on another host port (for example `APP_PORT=8081 docker compose up -d app` or an equivalent orchestrator service) behind a WebSocket-capable load balancer. Sticky sessions are not required because replay uses PostgreSQL; only the advisory-lock leader simulates and both instances share Redis pub/sub.

### Option B — Render Blueprint

`render.yaml` defines a Docker web service + PostgreSQL database. Create a new Blueprint from the GitHub repo, set `ADMIN_PASSWORD`, `FAN_PASSWORD` and optionally `GROQ_API_KEY` / `GEMINI_API_KEY` in the dashboard, then deploy. Use an always-on instance type: free instances sleep, which stops the simulator and breaks the live-link requirement. For two instances, provision Render Key Value (Redis), set `REDIS_URL`, and scale to two instances.

### Option C — Railway / Fly.io / a VPS

- Deploy the repository with the included `Dockerfile`.
- Attach a managed PostgreSQL database and set `DATABASE_URL` (add `sslmode=require` if required).
- Set `JWT_SECRET`, `ADMIN_PASSWORD`, `FAN_PASSWORD`, `NODE_ENV=production`, `TRUST_PROXY=true`.
- Optional: attach Redis and set `REDIS_URL`; add a WebSocket-capable proxy/LB on port 8080.
- Health check: `GET /api/health`.
- Keep it running at least until 31 Jan.

### After deploying

```bash
BASE_URL=https://your-app.example ADMIN_EMAIL=... ADMIN_PASSWORD=... FAN_EMAIL=... FAN_PASSWORD=... npm run test:contract
BASE_URL=https://your-app.example npm run loadtest -- --clients 50 --balls 6 --reconnect
```

Then submit the repo URL and live URL.

## Design notes and trade-offs

- **One match (`demo`).** The brief requires an always-live `demo`; IDs other than `demo` return 404. Schema (`match_id` on every table) is ready for more matches.
- **1-based overs and explicit loop number.** Predictions scope to `(loop, innings, over)` so the same over number in a new loop is a fresh window.
- **In-process rate limit for signup and Ask.** DB-backed sliding windows are used for chat (per user/match). Auth rate limiting is generous (60 signups / 10 min / IP) and per instance; use Redis or an edge limiter for multi-instance hardening.
- **Simulator inside the web service.** Convenient for a single deploy; advisory-lock leader election makes multiple instances safe. At very large scale, a dedicated simulator worker writing once and publishing to Redis is cleaner.
- **LLM presence check is local to the instance.** In a multi-instance Redis deployment, the simulator leader only knows about sockets on itself; if it has no local fans, commentary uses templates even if another instance has fans. Correctness and latency are unaffected.
- **Replay has no practical cap.** `GET /balls?since=` and WS replay return every ball after `since`. A client asking for `since=0` after weeks will receive a large replay; normal clients send their last `seq`.
- **PWA offline snapshot.** Service worker caches GET `/api/matches` (NetworkFirst) and the app also writes the scorecard + last 20 balls to localStorage. Offline shows the last saved scorecard, a banner and disables sending chat.
- **No push notifications.** Not implemented, not claimed.

## Project layout

```
src/shared/types.ts          Shared API/WS types
src/server/
  index.ts                   HTTP + WS bootstrap, static client, graceful shutdown
  config.ts                  Env loading and validation
  db.ts                      Pool, schema migration, seed, initial demo state
  engine.ts                  Pure cricket scoring engine + squads
  simulator.ts               Leader election, transactional ball pipeline, AI job queues
  hub.ts                     WS hub: subscribe-buffer-replay-flush, heartbeat, slow-socket drop
  events.ts                  In-process or Redis pub/sub event bus
  routes.ts                  REST API, auth, validation, chat/prediction transactions
  auth.ts                    bcrypt, JWT, requireAuth/optionalAuth/requireAdmin
  moderation.ts              Multilingual word list + LLM contextual moderation
  commentary.ts              Ball-only templates, LLM call, grounding check
  facts.ts                   REPEATABLE READ SQL fact builder
  ask-core.ts                Deterministic intent engine, refusal/injection guards, LLM validators
  ask.ts                     Ask orchestration
  summary.ts                 Innings highlight generator + persistence
  llm.ts                     Groq/Gemini client, timeout, budget, JSON extraction
  repository.ts              Shared SQL queries / row mapping
src/client/                  React app, hooks, components, Tailwind styles
public/                      Icons, favicon, PWA assets
tests/                       Vitest unit tests + live contract test
scripts/loadtest.mjs         50-client WS load/reconnect test
Dockerfile / docker-compose.yml / render.yaml
README.md / ARCHITECTURE.md
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the diagram, data model, reconnect proof, AI guardrails and the 100,000-fan failure analysis.
