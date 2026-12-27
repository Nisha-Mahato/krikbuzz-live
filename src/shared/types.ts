export type Role = 'fan' | 'admin';
export type Bucket = '0-5' | '6-10' | '11+';
export type TeamId = 'IND' | 'AUS';
export type ExtraType = 'wd' | 'nb' | null;
export type WicketType = 'bowled' | 'caught' | 'lbw';

export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];
export const MATCH_ID = 'demo';
export const TOTAL_OVERS = 20;

export interface PublicUser {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export interface TeamInfo {
  id: TeamId;
  name: string;
  short: string;
  primary: string;
}

export interface PlayerDef {
  name: string;
  role: 'batter' | 'wicket-keeper' | 'all-rounder' | 'bowler';
  bowler: boolean;
}

export interface TeamDef extends TeamInfo {
  players: PlayerDef[];
}

export interface MatchInfo {
  id: string;
  title: string;
  venue: string;
  totalOvers: number;
  teamA: TeamInfo;
  teamB: TeamInfo;
  status: 'live';
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  balls: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  dots: number;
}

export interface BatterCard extends BatterStats {
  strikeRate: number;
}

export interface BowlerCard extends BowlerStats {
  overs: string;
  economy: number;
}

export interface LastWicket {
  batter: string;
  type: WicketType;
  bowler: string;
  over: number;
  ball: number;
  score: string;
}

export interface OverBall {
  over: number;
  ballInOver: number;
  legal: boolean;
  runs: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: WicketType | null;
  text: string;
}

export interface Scorecard {
  matchId: string;
  loop: number;
  innings: 1 | 2;
  status: 'live' | 'match_complete';
  battingTeam: TeamInfo;
  bowlingTeam: TeamInfo;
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
  totalOvers: number;
  striker: BatterCard | null;
  nonStriker: BatterCard | null;
  bowler: BowlerCard | null;
  thisOver: OverBall[];
  lastWicket: LastWicket | null;
  result: string | null;
  updatedAt: string;
}

export interface SimState {
  loop: number;
  innings: 1 | 2;
  status: 'live' | 'match_complete';
  battingTeam: TeamId;
  bowlingTeam: TeamId;
  over: number;
  legalBallsInOver: number;
  totalLegalBalls: number;
  runs: number;
  wickets: number;
  extras: number;
  strikerIndex: number;
  nonStrikerIndex: number;
  nextBatterIndex: number;
  bowler: string;
  lastBowler: string | null;
  target: number | null;
  firstInningsRuns: number | null;
  firstInningsWickets: number | null;
  result: string | null;
  batting: Record<string, BatterStats>;
  bowling: Record<string, BowlerStats>;
  thisOver: OverBall[];
  lastWicket: LastWicket | null;
}

export interface DeliveryInput {
  batRuns: number;
  extraType: ExtraType;
  extraRuns: number;
  wicket: WicketType | null;
}

export interface ApplyBallEvents {
  overEnded: boolean;
  inningsEnded: 1 | 2 | null;
  matchEnded: boolean;
  completedOver: { innings: 1 | 2; over: number } | null;
}

export interface EngineBall {
  matchId: string;
  loop: number;
  innings: 1 | 2;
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
  thisOver: OverBall[];
}

export interface OpenPrediction {
  loop: number;
  innings: 1 | 2;
  over: number;
}

export interface BallScoreSummary {
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
}

export interface BallMessage extends EngineBall {
  type: 'ball';
  seq: number;
  score: BallScoreSummary;
  scorecard: Scorecard;
  openPrediction: OpenPrediction | null;
  createdAt: string;
  sentAt: string;
}

export interface BallRow {
  seq: number;
  matchId: string;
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

/** Balls replayed after reconnect come from storage and carry no engineered live scorecard. */
export interface ReplayBallMessage extends BallRow {
  type: 'ball';
}

export interface CommentaryMessage {
  type: 'commentary';
  matchId: string;
  seq: number;
  text: string;
  source: 'ai' | 'template';
  createdAt: string;
}

export interface PredictionRow {
  id: number;
  loop: number;
  innings: number;
  over: number;
  bucket: Bucket;
  score: number | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: number;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  scoredPredictions: number;
}

export interface LeaderboardMessage {
  type: 'leaderboard';
  matchId: string;
  leaderboard: LeaderboardEntry[];
  scoredOver?: { loop: number; innings: number; over: number; runs: number };
  updatedAt: string;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  user: { id: number; name: string };
  text: string;
  createdAt: string;
}

export interface ChatMessageEvent {
  type: 'chat';
  matchId: string;
  message: ChatMessage;
}

export interface InningsSummary {
  loop: number;
  innings: 1 | 2;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  highlights: string[];
  source: 'ai' | 'template';
}

export interface InningsSummaryEvent extends InningsSummary {
  type: 'innings_summary';
  matchId: string;
  createdAt: string;
}

export interface InningsEndEvent {
  type: 'innings_end';
  matchId: string;
  loop: number;
  innings: 1 | 2;
  battingTeam: TeamInfo;
  bowlingTeam: TeamInfo;
  runs: number;
  wickets: number;
  overs: string;
  target: number | null;
  createdAt: string;
}

export interface MatchEndEvent {
  type: 'match_end';
  matchId: string;
  loop: number;
  result: string;
  scorecard: Scorecard;
  nextLoop: number;
  createdAt: string;
}

export interface StateMessage {
  type: 'state';
  matchId: string;
  scorecard: Scorecard;
  openPrediction: OpenPrediction | null;
  lastResult: { loop: number; result: string; innings: 1 | 2; firstInningsRuns: number | null } | null;
  latestSeq: number;
  serverTime: string;
}

export interface SyncedMessage {
  type: 'synced';
  matchId: string;
  replayed: number;
  latestSeq: number;
}

export interface HelloMessage {
  type: 'hello';
  matchId: string;
  latestSeq: number;
  clients: number;
  heartbeatSeconds: number;
  serverTime: string;
}

export interface PongMessage {
  type: 'pong';
  serverTime: string;
}

export type ServerWsMessage =
  | BallMessage
  | ReplayBallMessage
  | CommentaryMessage
  | LeaderboardMessage
  | ChatMessageEvent
  | InningsSummaryEvent
  | InningsEndEvent
  | MatchEndEvent
  | StateMessage
  | SyncedMessage
  | HelloMessage
  | PongMessage;

export interface MatchDetail {
  match: MatchInfo;
  loop: number;
  scorecard: Scorecard;
  openPrediction: OpenPrediction | null;
  latestSeq: number;
  lastResult: { loop: number; result: string } | null;
  myPredictions: PredictionRow[];
  serverTime: string;
}
