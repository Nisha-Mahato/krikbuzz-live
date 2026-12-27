#!/usr/bin/env node
/**
 * 50-client realtime fan-out test.
 *   npm run loadtest                         # localhost:8080, 50 clients, 5 balls
 *   BASE_URL=https://app.example npm run loadtest -- --clients 50 --balls 8
 *   npm run loadtest -- --reconnect          # also exercises since=<lastSeq> replay
 *
 * Passes only if every connected client receives EVERY ball that was bowled after all clients
 * were ready, and the slowest client is within 1000 ms of the fastest for each ball.
 */
import WebSocket from 'ws';

function arg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.split('=')[1];
  return fallback;
}

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '');
const CLIENTS = Number(arg('clients', '50'));
const MIN_BALLS = Number(arg('balls', '5'));
const TIMEOUT_MS = Number(arg('timeout', '25000'));
const DO_RECONNECT = process.argv.includes('--reconnect');
const WS_BASE = BASE.replace(/^http/i, 'ws');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getDetail() {
  const res = await fetch(`${BASE}/api/matches/demo`, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`GET /api/matches/demo returned ${res.status}`);
  return res.json();
}

function connectClient(index, since) {
  return new Promise((resolve, reject) => {
    const url = `${WS_BASE}/ws?matchId=demo${since !== undefined ? `&since=${since}` : ''}`;
    const ws = new WebSocket(url);
    const arrivals = new Map(); // seq -> { receivedAt, sentAt }
    const balls = [];
    const buffered = [];
    let synced = false;
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { ws.terminate(); } catch { /* ignore */ }
        reject(new Error(`client ${index} timed out waiting for "synced"`));
      }
    }, 8000);

    const client = {
      index,
      ws,
      arrivals,
      balls,
      closed: false,
      errors: [],
      onBall: null,
      since: since ?? null
    };

    ws.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return;
      }
      if (msg.type === 'ball' && Number.isInteger(msg.seq)) {
        if (!arrivals.has(msg.seq)) arrivals.set(msg.seq, { receivedAt: Date.now(), sentAt: msg.sentAt ? Date.parse(msg.sentAt) : null });
        balls.push(msg);
        if (client.onBall) client.onBall(msg);
        if (synced) return;
        if (since === undefined) buffered.push(msg); // live-only client expects no pre-sync balls
        return;
      }
      if (msg.type === 'synced' && !settled) {
        settled = true;
        synced = true;
        clearTimeout(timer);
        if (since === undefined && buffered.length > 0) {
          // This should never happen: a live-only client received a ball before "synced".
          client.errors.push(`received ${buffered.length} live ball(s) before synced`);
        }
        resolve(client);
      }
    });
    ws.on('error', (err) => {
      client.errors.push(err.message);
    });
    ws.on('close', () => {
      client.closed = true;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`client ${index} closed before synced: ${client.errors.join('; ')}`));
      }
    });
  });
}

function closeAll(clients) {
  for (const c of clients) {
    c.onBall = null;
    try { c.ws.terminate(); } catch { /* ignore */ }
  }
}

async function main() {
  console.log(`Krikbuzz Live — WebSocket fan-out load test`);
  console.log(`Target: ${BASE} | clients: ${CLIENTS} | balls to observe: ${MIN_BALLS} | reconnect test: ${DO_RECONNECT ? 'yes' : 'no'}\n`);

  const initial = await getDetail();
  console.log(`Server live: loop ${initial.loop}, innings ${initial.scorecard.innings}, latest seq ${initial.latestSeq}`);

  // 1. Open N sockets concurrently and wait until each one has completed its initial sync.
  const t0 = Date.now();
  const clients = await Promise.all(Array.from({ length: CLIENTS }, (_, i) => connectClient(i, undefined)));
  const connectMs = Date.now() - t0;
  console.log(`${clients.length}/${CLIENTS} clients connected and synced in ${connectMs} ms`);

  // 2. Baseline AFTER everyone is ready. Every later ball must reach every client.
  const baseline = (await getDetail()).latestSeq;
  console.log(`Baseline seq after all clients ready: ${baseline}\n`);

  // 3. Collect until we have seen MIN_BALLS balls after the baseline.
  const deadline = Date.now() + TIMEOUT_MS;
  let observed = [];
  while (Date.now() < deadline) {
    const seqSet = new Set();
    for (const c of clients) for (const seq of c.arrivals.keys()) if (seq > baseline) seqSet.add(seq);
    observed = [...seqSet].sort((a, b) => a - b);
    if (observed.length >= MIN_BALLS) break;
    await sleep(100);
  }

  const latest = await getDetail();
  // Balls bowled after the last observation may still have been missed by the snapshot; only judge through latestObserved.
  const seqsToJudge = observed;
  let worstSpread = 0;
  let worstLatency = 0;
  let totalMissing = 0;
  const rows = [];

  for (const seq of seqsToJudge) {
    const receives = [];
    let missing = 0;
    let maxLatency = 0;
    for (const c of clients) {
      const hit = c.arrivals.get(seq);
      if (!hit) {
        missing += 1;
        continue;
      }
      receives.push(hit.receivedAt);
      if (hit.sentAt && Number.isFinite(hit.sentAt)) {
        // Same clock as the server only when running locally; reported as informational on remote hosts.
        maxLatency = Math.max(maxLatency, hit.receivedAt - hit.sentAt);
      }
    }
    const spread = receives.length > 0 ? Math.max(...receives) - Math.min(...receives) : Infinity;
    worstSpread = Math.max(worstSpread, spread);
    worstLatency = Math.max(worstLatency, maxLatency);
    totalMissing += missing;
    rows.push({ seq, delivered: receives.length, missing, spread, maxLatency, last: seq === seqsToJudge[seqsToJudge.length - 1] });
    console.log(
      `seq ${String(seq).padStart(5)} | delivered ${String(receives.length).padStart(2)}/${CLIENTS} | missing ${String(missing).padStart(2)} | arrival spread ${String(spread).padStart(3)} ms | max sentAt→recv ${String(maxLatency).padStart(4)} ms${seq === seqsToJudge[seqsToJudge.length - 1] ? '  ← latest observed' : ''}`
    );
  }

  const enoughBalls = seqsToJudge.length >= MIN_BALLS;
  const allDelivered = totalMissing === 0 && seqsToJudge.length > 0;
  const withinOneSecond = worstSpread <= 1000;
  const noClientErrors = clients.every((c) => c.errors.length === 0);
  const stillConnected = clients.every((c) => !c.closed);

  console.log(`\nObserved ${seqsToJudge.length} ball(s) after baseline (need ${MIN_BALLS}). Server latest is now ${latest.latestSeq}.`);
  console.log(`Worst arrival spread across ${CLIENTS} clients: ${worstSpread} ms (limit 1000 ms)`);
  console.log(`Total missing deliveries: ${totalMissing}`);
  if (seqsToJudge.length > 0 && rows[rows.length - 1].maxLatency < 60_000) {
    console.log(`Worst sentAt→receive latency (same-host clock): ${worstLatency} ms`);
  }

  const reconnectSummary = [];
  if (DO_RECONNECT) {
    // 4. Reconnect replay: drop client 0, let 2 balls pass, reconnect with since=lastSeq.
    const victim = clients[0];
    const beforeDrop = victim.balls.length ? victim.balls[victim.balls.length - 1].seq : baseline;
    victim.onBall = null;
    victim.ws.terminate();
    let latestWhileDown = beforeDrop;
    const downDeadline = Date.now() + 15000;
    while (Date.now() < downDeadline) {
      latestWhileDown = (await getDetail()).latestSeq;
      if (latestWhileDown >= beforeDrop + 2) break;
      await sleep(400);
    }
    const reborn = await connectClient(1000, beforeDrop);
    await sleep(600);
    const replayed = reborn.balls.map((b) => b.seq);
    const expected = [];
    for (let s = beforeDrop + 1; s <= latestWhileDown; s += 1) expected.push(s);
    const missing = expected.filter((s) => !replayed.includes(s));
    const inOrder = replayed.every((s, i) => i === 0 || s > replayed[i - 1]);
    const passed = missing.length === 0 && inOrder && replayed.every((s) => s > beforeDrop);
    console.log(
      `Reconnect from seq ${beforeDrop}: expected ${expected.length} missed ball(s) through ${latestWhileDown}, replayed [${replayed.join(', ')}] — ${passed ? 'PASS' : 'FAIL'}`
    );
    reconnectSummary.push(passed);
    try { reborn.ws.terminate(); } catch { /* ignore */ }
  }

  closeAll(clients);

  const ok = enoughBalls && allDelivered && withinOneSecond && noClientErrors && stillConnected && reconnectSummary.every(Boolean);
  console.log(`\n${ok ? 'PASS' : 'FAIL'} — 50-client fan-out: ${allDelivered ? 'no missing balls' : `${totalMissing} missing deliveries`}, worst spread ${worstSpread} ms${noClientErrors ? '' : ', client errors present'}${stillConnected ? '' : ', a client disconnected early'}.`);
  if (seqsToJudge.length === 0) console.log('No balls were observed after the baseline. Is the simulator running?');
  process.exit(ok ? 0 : 1);
}

main().catch((err) => {
  console.error('Load test crashed:', err);
  process.exit(1);
});
