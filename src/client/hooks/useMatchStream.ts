import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api';
import { ApiError } from '../api';
import type {
  BallMessage,
  Bucket,
  ChatMessage,
  ExtraType,
  InningsEndEvent,
  InningsSummary,
  LeaderboardEntry,
  LeaderboardMessage,
  MatchDetail,
  MatchEndEvent,
  OpenPrediction,
  PredictionRow,
  ReplayBallMessage,
  Scorecard,
  ServerWsMessage,
  WicketType
} from '../../shared/types';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';
export type LoadStatus = 'loading' | 'ready' | 'error';

export interface DisplayBall {
  seq: number;
  loop: number;
  innings: number;
  over: number;
  ballInOver: number;
  legal: boolean;
  runs: number;
  batRuns: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissed: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  commentary: string | null;
  commentarySource: 'ai' | 'template' | null;
  createdAt: string;
}

export interface ScoringNotice {
  key: number;
  loop: number;
  innings: number;
  over: number;
  runs: number;
  bucket: Bucket | null;
  points: number | null;
}

interface OfflineSnapshot {
  v: 1;
  savedAt: string;
  scorecard: Scorecard;
  openPrediction: OpenPrediction | null;
  lastResult: { loop: number; result: string } | null;
  latestSeq: number;
  balls: DisplayBall[];
}

const SNAPSHOT_KEY = 'krikbuzz:offline-snapshot:demo';
const MAX_BALLS = 100;

function readSnapshot(): OfflineSnapshot | null {
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineSnapshot;
    if (parsed?.v !== 1 || !parsed.scorecard || typeof parsed.scorecard.runs !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSnapshot(snapshot: OfflineSnapshot): void {
  try {
    window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Storage quota / private mode: offline snapshot is best-effort.
  }
}

function scorePredictionLocal(predicted: Bucket, actualOverRuns: number): number {
  const buckets: Bucket[] = ['0-5', '6-10', '11+'];
  const actual: Bucket = actualOverRuns <= 5 ? '0-5' : actualOverRuns <= 10 ? '6-10' : '11+';
  const diff = Math.abs(buckets.indexOf(predicted) - buckets.indexOf(actual));
  return diff === 0 ? 10 : diff === 1 ? 3 : 0;
}

function toDisplayBall(msg: BallMessage | ReplayBallMessage): DisplayBall {
  return {
    seq: msg.seq,
    loop: msg.loop,
    innings: msg.innings,
    over: msg.over,
    ballInOver: msg.ballInOver,
    legal: msg.legal,
    runs: msg.runs,
    batRuns: msg.batRuns,
    extras: msg.extras,
    extraType: msg.extraType,
    isWicket: msg.isWicket,
    wicketType: msg.wicketType,
    dismissed: msg.dismissed,
    batter: msg.batter,
    nonStriker: msg.nonStriker,
    bowler: msg.bowler,
    commentary: 'commentary' in msg ? msg.commentary ?? null : null,
    commentarySource: 'commentarySource' in msg ? msg.commentarySource ?? null : null,
    createdAt: msg.createdAt
  };
}

function mergeChat(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const map = new Map<number, ChatMessage>();
  for (const m of existing) map.set(m.id, m);
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort((a, b) => a.id - b.id).slice(-100);
}

export interface MatchStream {
  status: LoadStatus;
  loadError: string | null;
  scorecard: Scorecard | null;
  openPrediction: OpenPrediction | null;
  lastResult: { loop: number; result: string } | null;
  latestSeq: number;
  balls: DisplayBall[];
  leaderboard: LeaderboardEntry[];
  leaderboardError: string | null;
  myPredictions: PredictionRow[];
  chatMessages: ChatMessage[];
  chatLoaded: boolean;
  chatError: string | null;
  connectedClients: number;
  connection: ConnectionState;
  catchup: number | null;
  summaries: InningsSummary[];
  matchEnd: MatchEndEvent | null;
  inningsBreak: InningsEndEvent | null;
  scoringNotice: ScoringNotice | null;
  usingSnapshot: boolean;
  snapshotAt: string | null;
  retry: () => void;
  reloadLeaderboard: () => void;
  reloadChat: () => void;
  dismissSummary: (summary: InningsSummary) => void;
  clearMatchEnd: () => void;
  clearScoringNotice: () => void;
  submitPrediction: (bucket: Bucket) => Promise<PredictionRow>;
  reconcilePredictionError: (err: unknown) => void;
  sendChat: (text: string) => Promise<void>;
}

export function useMatchStream(token: string | null, authReady: boolean): MatchStream {
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [openPrediction, setOpenPrediction] = useState<OpenPrediction | null>(null);
  const [lastResult, setLastResult] = useState<{ loop: number; result: string } | null>(null);
  const [latestSeq, setLatestSeq] = useState(0);
  const [balls, setBalls] = useState<DisplayBall[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionRow[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatLoaded, setChatLoaded] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [connectedClients, setConnectedClients] = useState(0);
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [catchup, setCatchup] = useState<number | null>(null);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [matchEnd, setMatchEnd] = useState<MatchEndEvent | null>(null);
  const [inningsBreak, setInningsBreak] = useState<InningsEndEvent | null>(null);
  const [scoringNotice, setScoringNotice] = useState<ScoringNotice | null>(null);
  const [usingSnapshot, setUsingSnapshot] = useState(false);
  const [snapshotAt, setSnapshotAt] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const reloadTimerRef = useRef<number | null>(null);
  const catchupTimerRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);
  const hasSyncedRef = useRef(false);
  const tokenRef = useRef(token);
  const prevTokenRef = useRef(token);
  const statusRef = useRef<LoadStatus>('loading');
  const scorecardRef = useRef<Scorecard | null>(null);
  const openPredictionRef = useRef<OpenPrediction | null>(null);
  const lastResultRef = useRef<{ loop: number; result: string } | null>(null);
  const latestSeqRef = useRef(0);
  const ballsRef = useRef<DisplayBall[]>([]);
  const myPredictionsRef = useRef<PredictionRow[]>([]);
  const usingSnapshotRef = useRef(false);

  tokenRef.current = token;

  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    scorecardRef.current = scorecard;
  }, [scorecard]);
  useEffect(() => {
    openPredictionRef.current = openPrediction;
  }, [openPrediction]);
  useEffect(() => {
    lastResultRef.current = lastResult;
  }, [lastResult]);
  useEffect(() => {
    ballsRef.current = balls;
  }, [balls]);
  useEffect(() => {
    myPredictionsRef.current = myPredictions;
  }, [myPredictions]);
  useEffect(() => {
    usingSnapshotRef.current = usingSnapshot;
  }, [usingSnapshot]);

  const reconnectSince = useCallback((): number => {
    return hasSyncedRef.current ? latestSeqRef.current : Math.max(0, latestSeqRef.current - 30);
  }, []);

  const appendChat = useCallback((message: ChatMessage): void => {
    setChatMessages((prev) => mergeChat(prev, [message]));
  }, []);

  const handleLeaderboard = useCallback((msg: LeaderboardMessage): void => {
    setLeaderboard(msg.leaderboard);
    setLeaderboardError(null);
    const scored = msg.scoredOver;
    if (!scored) return;
    const mine = myPredictionsRef.current.find(
      (p) => p.loop === scored.loop && p.innings === scored.innings && p.over === scored.over
    );
    let bucket: Bucket | null = null;
    let points: number | null = null;
    if (mine) {
      bucket = mine.bucket;
      points = scorePredictionLocal(mine.bucket, scored.runs);
      setMyPredictions((prev) =>
        prev.map((p) =>
          p.loop === scored.loop && p.innings === scored.innings && p.over === scored.over ? { ...p, score: points } : p
        )
      );
    }
    const key = Date.now();
    setScoringNotice({
      key,
      loop: scored.loop,
      innings: scored.innings,
      over: scored.over,
      runs: scored.runs,
      bucket,
      points
    });
    window.setTimeout(() => {
      setScoringNotice((cur) => (cur && cur.key === key ? null : cur));
    }, 5500);
  }, []);

  const handleBall = useCallback((msg: BallMessage | ReplayBallMessage): void => {
    latestSeqRef.current = Math.max(latestSeqRef.current, msg.seq);
    setLatestSeq(latestSeqRef.current);

    const display = toDisplayBall(msg);
    setBalls((prev) => {
      if (prev.some((b) => b.seq === msg.seq)) return prev;
      const next = [...prev, display].sort((a, b) => a.seq - b.seq);
      return next.length > MAX_BALLS ? next.slice(next.length - MAX_BALLS) : next;
    });

    if ('scorecard' in msg && msg.scorecard) {
      const nextCard = msg.scorecard;
      if (scorecardRef.current && nextCard.loop > scorecardRef.current.loop) {
        setMyPredictions([]);
        myPredictionsRef.current = [];
      }
      scorecardRef.current = nextCard;
      setScorecard(nextCard);
      setOpenPrediction(msg.openPrediction ?? null);
      openPredictionRef.current = msg.openPrediction ?? null;
      if (statusRef.current !== 'ready') {
        statusRef.current = 'ready';
        setStatus('ready');
      }
    }
  }, []);

  const handleState = useCallback(
    (msg: Extract<ServerWsMessage, { type: 'state' }>): void => {
      const nextCard = msg.scorecard;
      if (scorecardRef.current && nextCard.loop > scorecardRef.current.loop) {
        setMyPredictions([]);
        myPredictionsRef.current = [];
      }
      scorecardRef.current = nextCard;
      setScorecard(nextCard);
      setOpenPrediction(msg.openPrediction);
      openPredictionRef.current = msg.openPrediction;
      const lr = msg.lastResult ? { loop: msg.lastResult.loop, result: msg.lastResult.result } : null;
      lastResultRef.current = lr;
      setLastResult(lr);
      if (msg.latestSeq > latestSeqRef.current) {
        latestSeqRef.current = msg.latestSeq;
        setLatestSeq(latestSeqRef.current);
      }
    },
    []
  );

  const handleMessage = useCallback(
    (msg: ServerWsMessage): void => {
      switch (msg.type) {
        case 'hello':
          setConnectedClients(msg.clients);
          break;
        case 'ball':
          handleBall(msg);
          break;
        case 'commentary':
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq ? { ...b, commentary: msg.text, commentarySource: msg.source } : b
            )
          );
          break;
        case 'chat':
          appendChat(msg.message);
          break;
        case 'leaderboard':
          handleLeaderboard(msg);
          break;
        case 'state':
          handleState(msg);
          break;
        case 'innings_end':
          setInningsBreak(msg);
          window.setTimeout(() => setInningsBreak((cur) => (cur && cur.createdAt === msg.createdAt ? null : cur)), 6000);
          break;
        case 'match_end':
          setMatchEnd(msg);
          break;
        case 'innings_summary':
          setSummaries((prev) => [
            { ...msg },
            ...prev.filter((s) => !(s.loop === msg.loop && s.innings === msg.innings))
          ]);
          break;
        case 'synced': {
          // Initial history replay is not a "reconnect" — only announce catch-up after a real drop.
          const wasReconnect = hasSyncedRef.current;
          hasSyncedRef.current = true;
          retryCountRef.current = 0;
          setConnection('live');
          setUsingSnapshot(false);
          setSnapshotAt(null);
          setStatus('ready');
          statusRef.current = 'ready';
          setLoadError(null);
          if (wasReconnect && msg.replayed > 0) {
            setCatchup(msg.replayed);
            if (catchupTimerRef.current) window.clearTimeout(catchupTimerRef.current);
            catchupTimerRef.current = window.setTimeout(() => setCatchup(null), 4500);
          }
          break;
        }
        case 'pong':
          break;
        default:
          break;
      }
    },
    [appendChat, handleBall, handleLeaderboard, handleState]
  );

  const scheduleReconnect = useCallback((): void => {
    if (!mountedRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setConnection('offline');
      return;
    }
    setConnection('reconnecting');
    if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    const attempt = retryCountRef.current;
    retryCountRef.current = Math.min(attempt + 1, 6);
    const delay = Math.min(8000, 500 * 2 ** attempt) + Math.round(Math.random() * 250);
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null;
      if (!mountedRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnection('offline');
        return;
      }
      connectSocketRef.current(reconnectSince(), false);
    }, delay);
  }, [reconnectSince]);

  const connectSocket = useCallback(
    (since: number, initial: boolean): void => {
      if (!mountedRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setConnection('offline');
        return;
      }
      // Single active socket: detach and close any previous one without triggering backoff.
      const previous = wsRef.current;
      if (previous) {
        wsRef.current = null;
        previous.onclose = null;
        previous.onmessage = null;
        previous.onerror = null;
        try {
          previous.close();
        } catch {
          // already closing
        }
      }
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      setConnection(initial && !hasSyncedRef.current ? 'connecting' : 'reconnecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?matchId=demo&since=${since}`;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as ServerWsMessage;
          handleMessage(parsed);
        } catch {
          // Ignore malformed frames; the feed is server-push JSON.
        }
      };
      ws.onerror = () => {
        // The close event that follows owns reconnect scheduling.
      };
      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (!mountedRef.current) return;
        scheduleReconnect();
      };
    },
    [handleMessage, scheduleReconnect]
  );
  const connectSocketRef = useRef(connectSocket);
  useEffect(() => {
    connectSocketRef.current = connectSocket;
  }, [connectSocket]);

  const applyDetail = useCallback((detail: MatchDetail): void => {
    scorecardRef.current = detail.scorecard;
    openPredictionRef.current = detail.openPrediction;
    lastResultRef.current = detail.lastResult;
    latestSeqRef.current = Math.max(latestSeqRef.current, detail.latestSeq);
    myPredictionsRef.current = detail.myPredictions;
    setScorecard(detail.scorecard);
    setOpenPrediction(detail.openPrediction);
    setLastResult(detail.lastResult);
    setLatestSeq(latestSeqRef.current);
    setMyPredictions(detail.myPredictions);
    setUsingSnapshot(false);
    setSnapshotAt(null);
    setLoadError(null);
    setStatus('ready');
    statusRef.current = 'ready';
  }, []);

  const applySnapshot = useCallback((snap: OfflineSnapshot): void => {
    scorecardRef.current = snap.scorecard;
    openPredictionRef.current = snap.openPrediction;
    lastResultRef.current = snap.lastResult;
    latestSeqRef.current = Math.max(latestSeqRef.current, snap.latestSeq);
    ballsRef.current = snap.balls;
    setScorecard(snap.scorecard);
    setOpenPrediction(snap.openPrediction);
    setLastResult(snap.lastResult);
    setLatestSeq(latestSeqRef.current);
    setBalls(snap.balls);
    setUsingSnapshot(true);
    usingSnapshotRef.current = true;
    setSnapshotAt(snap.savedAt);
    setLoadError(null);
    setStatus('ready');
    statusRef.current = 'ready';
  }, []);

  const loadInitial = useCallback(
    async (isRetry: boolean): Promise<void> => {
      if (!mountedRef.current) return;
      if (reloadTimerRef.current) {
        window.clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = null;
      }
      if (!isRetry) {
        setStatus((prev) => (prev === 'ready' ? prev : 'loading'));
      }
      try {
        const detail = await api.fetchMatch(tokenRef.current);
        if (!mountedRef.current) return;
        applyDetail(detail);
        // Secondary panels load independently; a failure there must not hide the scorecard.
        void api
          .fetchLeaderboard()
          .then((lb) => {
            if (mountedRef.current) {
              setLeaderboard(lb);
              setLeaderboardError(null);
            }
          })
          .catch(() => {
            if (mountedRef.current) setLeaderboardError('Could not load the leaderboard.');
          });
        void api
          .fetchChat(60)
          .then((messages) => {
            if (!mountedRef.current) return;
            setChatMessages((prev) => mergeChat(prev, messages));
            setChatLoaded(true);
            setChatError(null);
          })
          .catch(() => {
            if (!mountedRef.current) return;
            setChatLoaded(true);
            setChatError('Could not load fan chat.');
          });
        hasSyncedRef.current = false;
        connectSocketRef.current(Math.max(0, latestSeqRef.current - 30), true);
      } catch (err) {
        if (!mountedRef.current) return;
        const snap = readSnapshot();
        if (snap) {
          applySnapshot(snap);
          setConnection(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
        } else {
          setLoadError((err as Error).message || 'Could not load the match.');
          setStatus('error');
          statusRef.current = 'error';
        }
        reloadTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) void loadInitialRef.current(true);
        }, 5000);
      }
    },
    [applyDetail, applySnapshot]
  );
  const loadInitialRef = useRef(loadInitial);
  useEffect(() => {
    loadInitialRef.current = loadInitial;
  }, [loadInitial]);

  useEffect(() => {
    mountedRef.current = true;
    void loadInitial(false);

    const onOnline = (): void => {
      if (!mountedRef.current) return;
      if (statusRef.current === 'error' || usingSnapshotRef.current) {
        void loadInitialRef.current(true);
      } else if (statusRef.current === 'ready') {
        retryCountRef.current = 0;
        connectSocketRef.current(reconnectSince(), false);
      }
    };
    const onOffline = (): void => {
      setConnection('offline');
      if (retryTimerRef.current) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      const ws = wsRef.current;
      if (ws) {
        wsRef.current = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      if (reloadTimerRef.current) window.clearTimeout(reloadTimerRef.current);
      if (catchupTimerRef.current) window.clearTimeout(catchupTimerRef.current);
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };
  }, [loadInitial, reconnectSince]);

  // Persist a compact offline scorecard (and last few balls) whenever live state changes.
  useEffect(() => {
    if (status !== 'ready' || !scorecard || usingSnapshot) return;
    writeSnapshot({
      v: 1,
      savedAt: new Date().toISOString(),
      scorecard,
      openPrediction,
      lastResult,
      latestSeq,
      balls: balls.slice(-20)
    });
  }, [status, scorecard, openPrediction, lastResult, latestSeq, balls, usingSnapshot]);

  // When auth changes after the first load, refresh this fan's predictions without disturbing the live feed.
  useEffect(() => {
    if (!authReady) return;
    if (prevTokenRef.current === token) return;
    prevTokenRef.current = token;
    if (!token) {
      setMyPredictions([]);
      myPredictionsRef.current = [];
      return;
    }
    void api
      .fetchMatch(token)
      .then((detail) => {
        if (!mountedRef.current) return;
        setMyPredictions(detail.myPredictions);
        myPredictionsRef.current = detail.myPredictions;
        if (!openPredictionRef.current && detail.openPrediction) {
          setOpenPrediction(detail.openPrediction);
          openPredictionRef.current = detail.openPrediction;
        }
      })
      .catch(() => {
        // Keep the current feed; the next action will surface auth errors if the token is invalid.
      });
  }, [authReady, token]);

  const retry = useCallback((): void => {
    retryCountRef.current = 0;
    void loadInitialRef.current(true);
  }, []);

  const reloadLeaderboard = useCallback((): void => {
    setLeaderboardError(null);
    void api
      .fetchLeaderboard()
      .then((lb) => {
        if (mountedRef.current) setLeaderboard(lb);
      })
      .catch(() => {
        if (mountedRef.current) setLeaderboardError('Could not load the leaderboard.');
      });
  }, []);

  const reloadChat = useCallback((): void => {
    setChatError(null);
    void api
      .fetchChat(60)
      .then((messages) => {
        if (!mountedRef.current) return;
        setChatMessages((prev) => mergeChat(prev, messages));
        setChatLoaded(true);
      })
      .catch(() => {
        if (mountedRef.current) setChatError('Could not load fan chat.');
      });
  }, []);

  const dismissSummary = useCallback((summary: InningsSummary): void => {
    setSummaries((prev) => prev.filter((s) => !(s.loop === summary.loop && s.innings === summary.innings)));
  }, []);

  const clearMatchEnd = useCallback((): void => setMatchEnd(null), []);
  const clearScoringNotice = useCallback((): void => setScoringNotice(null), []);

  const submitPrediction = useCallback(async (bucket: Bucket): Promise<PredictionRow> => {
    const authToken = tokenRef.current;
    if (!authToken) throw new ApiError(401, 'Sign in to make a prediction.');
    const open = openPredictionRef.current;
    if (!open) throw new ApiError(409, 'Predictions are closed right now.');
    const prediction = await api.submitPrediction(authToken, {
      innings: open.innings,
      over: open.over,
      bucket
    });
    setMyPredictions((prev) => {
      const filtered = prev.filter(
        (p) => !(p.loop === prediction.loop && p.innings === prediction.innings && p.over === prediction.over)
      );
      const next = [...filtered, prediction];
      myPredictionsRef.current = next;
      return next;
    });
    return prediction;
  }, []);

  const reconcilePredictionError = useCallback((err: unknown): void => {
    if (!(err instanceof ApiError)) return;
    const payload = err.payload as {
      openPrediction?: OpenPrediction | null;
      existing?: PredictionRow | null;
    } | null;
    if (payload && 'openPrediction' in payload) {
      const nextOpen = payload.openPrediction ?? null;
      openPredictionRef.current = nextOpen;
      setOpenPrediction(nextOpen);
    }
    if (payload?.existing) {
      const existing = payload.existing;
      setMyPredictions((prev) => {
        const filtered = prev.filter(
          (p) => !(p.loop === existing.loop && p.innings === existing.innings && p.over === existing.over)
        );
        const next = [...filtered, existing];
        myPredictionsRef.current = next;
        return next;
      });
    }
  }, []);

  const sendChat = useCallback(
    async (text: string): Promise<void> => {
      const authToken = tokenRef.current;
      if (!authToken) throw new ApiError(401, 'Sign in to join the chat.');
      const message = await api.sendChat(authToken, text);
      appendChat(message);
    },
    [appendChat]
  );

  return {
    status,
    loadError,
    scorecard,
    openPrediction,
    lastResult,
    latestSeq,
    balls,
    leaderboard,
    leaderboardError,
    myPredictions,
    chatMessages,
    chatLoaded,
    chatError,
    connectedClients,
    connection,
    catchup,
    summaries,
    matchEnd,
    inningsBreak,
    scoringNotice,
    usingSnapshot,
    snapshotAt,
    retry,
    reloadLeaderboard,
    reloadChat,
    dismissSummary,
    clearMatchEnd,
    clearScoringNotice,
    submitPrediction,
    reconcilePredictionError,
    sendChat
  };
}
