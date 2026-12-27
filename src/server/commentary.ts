import { config, llmEnabled } from './config';
import { allPlayers } from './engine';
import { callLlm } from './llm';
import type { BallMessage, EngineBall, Scorecard } from '../shared/types';

export interface CommentaryResult {
  text: string;
  source: 'ai' | 'template';
}

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100
};

function legalBallsInThisOver(ball: EngineBall): number {
  return ball.thisOver.filter((b) => b.legal).length;
}

function scoreLine(scorecard: Scorecard): string {
  return `${scorecard.battingTeam.short} ${scorecard.runs}/${scorecard.wickets} (${scorecard.overs})`;
}

/** Deterministic, fully grounded one-line commentary. Also the fallback whenever the LLM is slow/limited. */
export function templateCommentary(ball: EngineBall, scorecard: Scorecard): string {
  const endOfOver = legalBallsInThisOver(ball) === 6;
  const score = `${scorecard.battingTeam.short} ${scorecard.runs}/${scorecard.wickets}`;
  let line: string;

  if (ball.isWicket) {
    if (ball.wicketType === 'bowled') {
      line = `Bowled him! ${ball.batter} departs as ${ball.bowler} strikes in over ${ball.over}.`;
    } else if (ball.wicketType === 'caught') {
      line = `Caught! ${ball.batter} has to go, ${ball.bowler} gets the wicket in over ${ball.over}.`;
    } else {
      line = `LBW! ${ball.batter} is trapped in front off ${ball.bowler} in over ${ball.over}.`;
    }
    line += ` ${scorecard.battingTeam.short} are ${scorecard.runs}/${scorecard.wickets}.`;
  } else if (ball.extraType === 'wd') {
    line = `Wide called, ${ball.extras} extra run${ball.extras === 1 ? '' : 's'}; ${ball.bowler} must re-bowl it. ${score}.`;
  } else if (ball.extraType === 'nb') {
    line =
      ball.batRuns > 0
        ? `No-ball, and ${ball.batRuns} off ${ball.batter}'s bat; ${ball.runs} run${ball.runs === 1 ? '' : 's'} in total. ${score}.`
        : `No-ball called on ${ball.bowler}; one extra run. ${score}.`;
  } else if (ball.runs === 6) {
    line = `Six! ${ball.batter} sends ${ball.bowler} over the rope. ${score}.`;
  } else if (ball.runs === 4) {
    line = `Four! ${ball.batter} beats the field off ${ball.bowler}. ${score}.`;
  } else if (ball.runs === 0) {
    line = `Dot ball. ${ball.bowler} keeps ${ball.batter} quiet. ${score}.`;
  } else {
    line = `${ball.runs} run${ball.runs === 1 ? '' : 's'} for ${ball.batter} off ${ball.bowler}. ${score}.`;
  }

  if (endOfOver) line += ` End of over ${ball.over}.`;
  return line;
}

function allowedNumbers(ball: EngineBall, scorecard: Scorecard): Set<string> {
  const values = new Set<number>([
    ball.over,
    ball.ballInOver,
    ball.runs,
    ball.batRuns,
    ball.extras,
    ball.thisOver.length,
    legalBallsInThisOver(ball),
    scorecard.runs,
    scorecard.wickets,
    scorecard.legalBalls,
    scorecard.extras,
    scorecard.loop
  ]);
  for (const part of `${scorecard.overs}`.split('.')) values.add(Number(part));
  values.add(Math.trunc(scorecard.runRate));
  values.add(Math.round(scorecard.runRate * 10) / 10);
  if (scorecard.target !== null) values.add(scorecard.target);
  if (scorecard.requiredRuns !== null) values.add(scorecard.requiredRuns);
  if (scorecard.requiredBalls !== null) values.add(scorecard.requiredBalls);

  const strings = new Set<string>();
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    strings.add(String(v));
    if (Number.isInteger(v) && v > 99) strings.add(v.toLocaleString('en-US'));
  }
  return strings;
}

function wordsWithTokens(text: string): string[] {
  return text
    .split(/[\s.,!?;:()"'“”‘’]+/)
    .map((w) => w.trim())
    .filter(Boolean);
}

/**
 * Reject an LLM line that introduces any number or player name not present in the ball's facts.
 * Exported for unit tests; the fallback template is always safe.
 */
export function isCommentaryGrounded(text: string, ball: EngineBall, scorecard: Scorecard): boolean {
  if (!text || text.length < 12 || text.length > 240) return false;
  if (/[\n\r]/.test(text)) return false;
  if (/https?:\/\/|www\.|```|\*\*|__/i.test(text)) return false;
  if (/\b(probably|maybe|perhaps|should have|could have|might have|what if|would have)\b/i.test(text)) return false;

  const allowed = allowedNumbers(ball, scorecard);
  const digitTokens = text.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  for (const token of digitTokens) {
    const normalized = token.replace(/,/g, '');
    if (!allowed.has(normalized)) return false;
    // "50" is not allowed just because "5" and "0" are separate stats.
  }

  const words = wordsWithTokens(text.toLowerCase());
  for (const word of words) {
    if (word in NUMBER_WORDS && !allowed.has(String(NUMBER_WORDS[word]))) return false;
  }

  // Every roster player mentioned must be one of the three players involved in this delivery.
  const allowedProper = new Set<string>(
    `${ball.batter} ${ball.nonStriker} ${ball.bowler} ${scorecard.battingTeam.name} ${scorecard.battingTeam.short} ${scorecard.bowlingTeam.name} ${scorecard.bowlingTeam.short}`
      .toLowerCase()
      .split(/\s+/)
  );
  const commonStarters = new Set([
    'the', 'a', 'an', 'in', 'at', 'on', 'after', 'before', 'end', 'over', 'what', 'that', 'this', 'it', 'he', 'they',
    'and', 'but', 'for', 'from', 'to', 'as', 'with', 'another', 'meanwhile', 'however', 'despite', 'chasing', 'bowling',
    'six', 'four', 'dot', 'bowled', 'caught', 'lbw', 'wide', 'no', 'single', 'double', 'three', 'two', 'one', 'run',
    'runs', 'wicket', 'wickets', 'new', 'good', 'straight', 'full', 'short', 'length', 'delivery', 'innings', 'target',
    'team', 'score', 'batter', 'bowler', 'ball'
  ]);
  for (const word of commonStarters) allowedProper.add(word);
  const involved = new Set(`${ball.batter} ${ball.nonStriker} ${ball.bowler}`.toLowerCase().split(/\s+/));
  for (const player of allPlayers()) {
    const parts = player.name.toLowerCase().split(/\s+/);
    const full = player.name.toLowerCase();
    const mentionedFull = text.toLowerCase().includes(full);
    const mentionedSurname = new RegExp(`\\b${parts[parts.length - 1]}\\b`, 'i').test(text);
    if ((mentionedFull || mentionedSurname) && !involved.has(parts[parts.length - 1])) return false;
  }
  // Reject invented proper nouns (e.g. a player who isn't in this match) as well.
  const properRegex = /[A-Z][a-z]+/g;
  let match: RegExpExecArray | null;
  while ((match = properRegex.exec(text)) !== null) {
    const token = match[0].toLowerCase();
    const before = text.slice(0, match.index).trimEnd();
    const atSentenceStart = before.length === 0 || /[.!?:\n"']$/.test(before);
    if (allowedProper.has(token)) continue;
    if (atSentenceStart && commonStarters.has(token)) continue;
    return false;
  }
  for (const token of text.match(/\b[A-Z]{2,4}\b/g) ?? []) {
    if (!allowedProper.has(token.toLowerCase())) return false;
  }
  return true;
}

export function commentaryFacts(ball: EngineBall, scorecard: Scorecard): Record<string, unknown> {
  return {
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    legalDelivery: ball.legal,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    runsFromThisDelivery: ball.runs,
    runsOffBat: ball.batRuns,
    extras: ball.extras,
    extraType: ball.extraType,
    wicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissed: ball.dismissed,
    battingTeam: scorecard.battingTeam.name,
    bowlingTeam: scorecard.bowlingTeam.name,
    score: `${scorecard.runs}/${scorecard.wickets}`,
    overs: scorecard.overs,
    runRate: scorecard.runRate,
    target: scorecard.target,
    thisOverSoFar: ball.thisOver.map((b) => b.text),
    endOfOver: legalBallsInThisOver(ball) === 6
  };
}

/**
 * Never blocks the ball pipeline: simulator broadcasts the ball first, then awaits this.
 * Calls the LLM only when at least one fan is connected and the provider is configured + within budget.
 */
export async function generateCommentary(
  ball: EngineBall,
  scorecard: Scorecard,
  hasConnectedFans: boolean
): Promise<CommentaryResult> {
  const fallback = templateCommentary(ball, scorecard);
  if (!hasConnectedFans || !config.llmCommentaryEnabled || !llmEnabled()) {
    return { text: fallback, source: 'template' };
  }

  const result = await callLlm({
    kind: 'commentary',
    maxTokens: 80,
    temperature: 0.55,
    system:
      'You are a crisp cricket radio commentator. Write ONE sentence of at most 18 words describing ONLY this delivery, using ONLY the supplied facts. Do NOT invent shot direction, fielders, crowd, weather, records, career stats, or any player, team or number not in the facts. Do not use markdown, quotes or emojis. If it is a wicket, say so.',
    user: `BALL FACTS: ${JSON.stringify(commentaryFacts(ball, scorecard))}\nWrite the one-line commentary now.`
  });

  if (result.ok && isCommentaryGrounded(result.text, ball, scorecard)) {
    return { text: result.text, source: 'ai' };
  }
  if (result.ok) {
    console.warn('[commentary] LLM line rejected by grounding check; using template');
  }
  return { text: fallback, source: 'template' };
}

export function liveBallForCommentary(message: BallMessage): { ball: EngineBall; scorecard: Scorecard } {
  return {
    ball: {
      matchId: message.matchId,
      loop: message.loop,
      innings: message.innings,
      over: message.over,
      ballInOver: message.ballInOver,
      legal: message.legal,
      runs: message.runs,
      batRuns: message.batRuns,
      extras: message.extras,
      extraType: message.extraType,
      isWicket: message.isWicket,
      wicketType: message.wicketType,
      dismissed: message.dismissed,
      batter: message.batter,
      nonStriker: message.nonStriker,
      bowler: message.bowler,
      thisOver: message.thisOver
    },
    scorecard: message.scorecard
  };
}
