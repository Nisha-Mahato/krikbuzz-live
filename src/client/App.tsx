import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Coffee,
  MessageCircle,
  RefreshCw,
  Target,
  Trophy,
  WifiOff,
  X
} from 'lucide-react';
import { useAuth } from './hooks/useAuth';
import { useMatchStream } from './hooks/useMatchStream';
import { Header } from './components/Header';
import { Scoreboard } from './components/Scoreboard';
import { ConnectionBanner } from './components/ConnectionBanner';
import { AskPanel } from './components/AskPanel';
import { BallFeed } from './components/BallFeed';
import { PredictionPanel } from './components/PredictionPanel';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { ChatPanel } from './components/ChatPanel';
import { AuthModal } from './components/AuthModal';
import { InningsSummaryModal } from './components/InningsSummaryModal';

type Tab = 'match' | 'predict' | 'chat';

const TABS: { id: Tab; label: string; icon: typeof Activity }[] = [
  { id: 'match', label: 'Match', icon: Activity },
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'chat', label: 'Chat', icon: MessageCircle }
];

function PageSkeleton(): JSX.Element {
  return (
    <main className="mx-auto max-w-7xl px-4 pb-24 pt-4 lg:pb-12 lg:pt-5">
      <Scoreboard scorecard={null} connection="connecting" connectedClients={0} lastResult={null} />
      <div className="mt-4 grid gap-4 lg:mt-5 lg:grid-cols-12 lg:gap-5">
        <div className="space-y-4 lg:col-span-7">
          <div className="card card-pad space-y-3">
            <div className="skeleton h-7 w-44" />
            <div className="skeleton h-20 w-full" />
            <div className="skeleton h-10 w-full" />
          </div>
          <div className="card card-pad space-y-3">
            <div className="skeleton h-7 w-36" />
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-3 rounded-xl border border-white/[0.04] p-3">
                <div className="skeleton h-10 w-10 rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-4 w-2/5" />
                  <div className="skeleton h-3 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-4 lg:col-span-5">
          <div className="card card-pad space-y-3">
            <div className="skeleton h-7 w-52" />
            <div className="grid grid-cols-3 gap-2">
              <div className="skeleton h-24" />
              <div className="skeleton h-24" />
              <div className="skeleton h-24" />
            </div>
            <div className="skeleton h-10 w-full" />
          </div>
          <div className="card card-pad space-y-3">
            <div className="skeleton h-7 w-44" />
            <div className="skeleton h-16 w-full" />
          </div>
        </div>
      </div>
    </main>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }): JSX.Element {
  return (
    <main className="mx-auto flex max-w-7xl flex-col items-center justify-center px-4 py-20 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-red-400/20 bg-red-400/10 text-red-300">
        <AlertCircle className="h-7 w-7" aria-hidden="true" />
      </div>
      <h1 className="mt-5 font-display text-4xl font-extrabold tracking-wide text-white">We lost the feed</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-white/55">{message}</p>
      <p className="mt-1 max-w-md text-xs text-white/35">
        Check your connection. If you were offline, the last saved scorecard will appear automatically once this device
        can reach Krikbuzz.
      </p>
      <button type="button" onClick={onRetry} className="btn btn-primary mt-5 h-10">
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
        Try again
      </button>
    </main>
  );
}

function MiniScoreBar({
  visible,
  runs,
  wickets,
  overs,
  short,
  subline,
  connection
}: {
  visible: boolean;
  runs: number;
  wickets: number;
  overs: string;
  short: string;
  subline: string;
  connection: 'connecting' | 'live' | 'reconnecting' | 'offline';
}): JSX.Element {
  return (
    <div
      className={`fixed inset-x-0 top-[58px] z-30 border-b border-white/[0.07] bg-pitch-950/92 backdrop-blur-xl transition-all duration-200 lg:hidden ${
        visible ? 'pointer-events-auto translate-y-0 opacity-100' : 'pointer-events-none -translate-y-3 opacity-0'
      }`}
      aria-hidden={!visible}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-400/10 font-display text-xs font-extrabold text-sky-300">
            {short}
          </span>
          <div className="leading-tight">
            <p className="font-display text-xl font-extrabold tracking-wide text-white">
              {runs}
              <span className="text-white/25">/</span>
              {wickets}
              <span className="ml-1.5 text-xs font-semibold text-white/40">{overs} ov</span>
            </p>
            <p className="truncate text-[10px] font-medium text-white/40">{subline}</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white/45">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              connection === 'live'
                ? 'animate-soft-pulse bg-lime-400'
                : connection === 'offline'
                  ? 'bg-red-400'
                  : 'bg-amber-400'
            }`}
            aria-hidden="true"
          />
          {connection === 'live' ? 'Live' : connection === 'offline' ? 'Offline' : 'Syncing'}
        </div>
      </div>
    </div>
  );
}

export default function App(): JSX.Element {
  const auth = useAuth();
  const stream = useMatchStream(auth.token, auth.ready);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [tab, setTab] = useState<Tab>('match');
  const [showMini, setShowMini] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  const openAuth = useCallback((mode: 'login' | 'signup'): void => {
    setAuthMode(mode);
    setAuthOpen(true);
  }, []);
  const closeAuth = useCallback((): void => setAuthOpen(false), []);
  const logout = useCallback((): void => auth.logout(), [auth]);

  useEffect(() => {
    const onScroll = (): void => setShowMini(window.scrollY > 230);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!stream.matchEnd) return;
    const timer = window.setTimeout(() => stream.clearMatchEnd(), 9000);
    return () => window.clearTimeout(timer);
  }, [stream.matchEnd, stream.clearMatchEnd]);

  const switchTab = (next: Tab): void => {
    setTab(next);
    if (window.matchMedia('(min-width: 1024px)').matches) return;
    // On phones the hero fills the first screen, so always bring the selected section under the mini score bar.
    window.requestAnimationFrame(() => {
      const el = contentRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY - 112;
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    });
  };

  const sc = stream.scorecard;
  const latestSummary = stream.summaries[0] ?? null;

  const scoringMessage = (() => {
    const notice = stream.scoringNotice;
    if (!notice) return null;
    if (notice.bucket === null || notice.points === null) return `Over ${notice.over} scored ${notice.runs} runs. Leaderboard updated.`;
    if (notice.points === 10) return `Called it! Over ${notice.over} scored ${notice.runs} — ${notice.bucket} was spot on. +10 points.`;
    if (notice.points === 3) return `Close call! Over ${notice.over} scored ${notice.runs} — your ${notice.bucket} pick was one bucket away. +3 points.`;
    return `Over ${notice.over} scored ${notice.runs} runs. Your ${notice.bucket} pick missed this one — go again next over.`;
  })();

  return (
    <div className="min-h-screen">
      <Header
        user={auth.user}
        token={auth.token}
        authReady={auth.ready}
        connection={stream.connection}
        onOpenAuth={openAuth}
        onLogout={logout}
      />

      {stream.status === 'loading' ? <PageSkeleton /> : null}

      {stream.status === 'error' ? (
        <ErrorState message={stream.loadError ?? 'The match could not be loaded.'} onRetry={stream.retry} />
      ) : null}

      {stream.status === 'ready' && sc ? (
        <>
          <MiniScoreBar
            visible={showMini}
            runs={sc.runs}
            wickets={sc.wickets}
            overs={sc.overs}
            short={sc.battingTeam.short}
            subline={
              sc.innings === 2 && sc.requiredRuns !== null && sc.requiredBalls !== null && sc.requiredRuns > 0
                ? `Need ${sc.requiredRuns} off ${sc.requiredBalls} · RRR ${sc.requiredRate?.toFixed(2) ?? '—'}`
                : `CRR ${sc.runRate.toFixed(2)} · ${sc.innings === 1 ? '1st innings' : '2nd innings'}`
            }
            connection={stream.connection}
          />

          <main className="mx-auto max-w-7xl px-4 pb-28 pt-4 lg:pb-10 lg:pt-5">
            <ConnectionBanner
              connection={stream.connection}
              catchup={stream.catchup}
              usingSnapshot={stream.usingSnapshot}
              snapshotAt={stream.snapshotAt}
            />

            {stream.matchEnd ? (
              <div
                className="mb-3 flex items-start justify-between gap-3 rounded-xl border border-amber-300/20 bg-gradient-to-r from-amber-400/[0.1] to-lime-400/[0.05] px-3.5 py-2.5 text-xs font-semibold text-amber-100"
                role="status"
              >
                <span className="flex items-start gap-2.5">
                  <Trophy className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                  <span>
                    <span className="font-extrabold text-white">Match complete:</span> {stream.matchEnd.result}. Loop{' '}
                    {stream.matchEnd.nextLoop} is already live.
                  </span>
                </span>
                <button
                  type="button"
                  onClick={stream.clearMatchEnd}
                  className="-mr-1 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white/45 hover:bg-white/[0.06] hover:text-white"
                  aria-label="Dismiss match result"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : null}

            {stream.inningsBreak ? (
              <div
                className="mb-3 flex items-start gap-2.5 rounded-xl border border-sky-400/20 bg-sky-400/[0.07] px-3.5 py-2.5 text-xs font-semibold text-sky-100"
                role="status"
              >
                <Coffee className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
                <span>
                  Innings break: {stream.inningsBreak.battingTeam.name} finished on {stream.inningsBreak.runs}/
                  {stream.inningsBreak.wickets} in {stream.inningsBreak.overs} overs.
                  {stream.inningsBreak.target ? ` ${stream.inningsBreak.bowlingTeam.name} need ${stream.inningsBreak.target} to win.` : ''}
                </span>
              </div>
            ) : null}

            <Scoreboard
              scorecard={sc}
              connection={stream.connection}
              connectedClients={stream.connectedClients}
              lastResult={stream.lastResult}
            />

            <div
              ref={contentRef}
              className="mt-4 grid scroll-mt-28 gap-4 lg:mt-5 lg:grid-cols-12 lg:gap-5"
            >
              <div className={`${tab === 'match' ? 'block' : 'hidden'} space-y-4 lg:col-span-7 lg:block`}>
                <AskPanel token={auth.token} />
                <BallFeed balls={stream.balls} loading={false} connection={stream.connection} />
              </div>

              <aside className="space-y-4 lg:col-span-5">
                <div className={`${tab === 'predict' ? 'block' : 'hidden'} space-y-4 lg:block`}>
                  <PredictionPanel
                    openPrediction={stream.openPrediction}
                    scorecard={sc}
                    myPredictions={stream.myPredictions}
                    user={auth.user}
                    authReady={auth.ready}
                    onSubmit={stream.submitPrediction}
                    onReconcileError={stream.reconcilePredictionError}
                    onRequireAuth={openAuth}
                  />
                  <LeaderboardPanel
                    leaderboard={stream.leaderboard}
                    error={stream.leaderboardError}
                    currentUserId={auth.user?.id ?? null}
                    onRetry={stream.reloadLeaderboard}
                  />
                </div>

                <div className={`${tab === 'chat' ? 'block' : 'hidden'} lg:block`}>
                  <ChatPanel
                    messages={stream.chatMessages}
                    loaded={stream.chatLoaded}
                    error={stream.chatError}
                    user={auth.user}
                    authReady={auth.ready}
                    connection={stream.connection}
                    onSend={stream.sendChat}
                    onReload={stream.reloadChat}
                    onRequireAuth={openAuth}
                  />
                </div>
              </aside>
            </div>

            <footer className="mt-8 hidden items-center justify-between gap-4 border-t border-white/[0.05] pt-5 text-[11px] text-white/25 lg:flex">
              <span>Krikbuzz Live · Every delivery stored before it is broadcast.</span>
              <span>Live scores · Over predictions · Grounded AI · Fan chat</span>
            </footer>
          </main>

          {/* Mobile bottom navigation */}
          <nav
            className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] bg-pitch-950/94 px-3 pt-1.5 backdrop-blur-xl lg:hidden"
            aria-label="Match sections"
          >
            <div className="mx-auto grid max-w-md grid-cols-3 gap-1">
              {TABS.map(({ id, label, icon: Icon }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => switchTab(id)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[10px] font-bold uppercase tracking-wider transition ${
                      active ? 'bg-lime-400/[0.1] text-lime-300' : 'text-white/40 hover:bg-white/[0.04] hover:text-white/70'
                    }`}
                  >
                    <span className="relative">
                      <Icon className="h-[19px] w-[19px]" aria-hidden="true" />
                      {id === 'predict' && stream.openPrediction && !stream.myPredictions.some(
                        (p) =>
                          p.loop === stream.openPrediction?.loop &&
                          p.innings === stream.openPrediction?.innings &&
                          p.over === stream.openPrediction?.over
                      ) ? (
                        <span className="absolute -right-1.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                      ) : null}
                    </span>
                    {label}
                  </button>
                );
              })}
            </div>
          </nav>

          {scoringMessage && stream.scoringNotice ? (
            <div
              className={`fixed bottom-24 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-xs font-semibold shadow-2xl backdrop-blur-xl lg:bottom-6 ${
                stream.scoringNotice.points === 10
                  ? 'border-lime-400/30 bg-pitch-850/95 text-lime-100'
                  : stream.scoringNotice.points === 3
                    ? 'border-sky-400/30 bg-pitch-850/95 text-sky-100'
                    : 'border-white/10 bg-pitch-850/95 text-white/80'
              }`}
              role="status"
              aria-live="polite"
            >
              {stream.scoringNotice.points !== null ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-lime-300" aria-hidden="true" />
              ) : (
                <Target className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
              )}
              <p className="flex-1 leading-relaxed">{scoringMessage}</p>
              <button
                type="button"
                onClick={stream.clearScoringNotice}
                className="-mr-1 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white/45 hover:bg-white/[0.06] hover:text-white"
                aria-label="Dismiss prediction result"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {stream.status === 'ready' && !sc ? (
        <main className="mx-auto flex max-w-7xl flex-col items-center justify-center px-4 py-20 text-center">
          <WifiOff className="h-8 w-8 text-amber-300" aria-hidden="true" />
          <h1 className="mt-4 font-display text-3xl font-extrabold tracking-wide">No scorecard yet</h1>
          <p className="mt-2 max-w-sm text-sm text-white/50">The live feed has not delivered a snapshot. Give it a moment and retry.</p>
          <button type="button" onClick={stream.retry} className="btn btn-primary mt-4 h-10">
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </main>
      ) : null}

      <AuthModal
        open={authOpen}
        initialMode={authMode}
        onClose={closeAuth}
        onLogin={auth.login}
        onSignup={auth.signup}
      />

      {latestSummary && !authOpen ? (
        <InningsSummaryModal summary={latestSummary} onDismiss={() => stream.dismissSummary(latestSummary)} />
      ) : null}
    </div>
  );
}
