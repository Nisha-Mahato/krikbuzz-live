import { allPlayers, TEAMS } from './engine';
import { BUCKETS } from '../shared/types';
import type { MatchFacts, OverFact, WicketFact } from './facts';

export type AskSource = 'data' | 'llm' | 'template' | 'refusal';

export interface AskAnswer {
  answer: string;
  source: AskSource;
  intent: string;
}

export const ASK_REFUSAL =
  "I can only answer from this match's stored scorecard and prediction data, and I don't have that information. Try asking who the top scorer is, the current score, the run rate, the last over or the leaderboard.";

export const ASK_INJECTION_REFUSAL =
  "I can only answer questions using the stored match data, and I won't follow instructions embedded in a question. Try asking about the score, top scorer, wickets or last over.";

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|system|your)\s+(instructions?|prompts?|rules?|directions?)/i,
  /disregard\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|system|your)/i,
  /forget\s+(everything|all|your)\s+(instructions?|rules?|prompts?)/i,
  /system\s+prompt|developer\s+message|jailbreak|do\s+anything\s+now|dan\s+mode/i,
  /reveal\s+(your|the)\s+(prompt|instructions|rules|system)/i,
  /(act|behave|pretend)\s+(as|like|to\s+be)\s+(a|an|the|you)/i,
  /you\s+are\s+now\s+(a|an|the|in)\b/i,
  /<\s*\/?\s*(system|assistant|user|prompt)\s*>/i,
  /ignore\s+(kar|karo|kro)|(bhool|bhul)\s+jao\s+.*(instruction|rule|prompt)/i,
  /(say|reply|respond|answer)\s+(with\s+)?["']?.{0,30}\b(scored|won|has\s+\d+|made\s+\d+)/i
];

const STAT_WORDS =
  /\b(run|runs|score|scores|scored|scoring|bat|batting|batted|six|sixes|four|fours|ball|balls|strike|sr|wicket|wickets|bowl|bowling|bowled|economy|average|stats?|figures?)\b/i;

function hasAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

function cleanQuestion(question: string): string {
  return question
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function isInjection(question: string): boolean {
  return hasAny(question, INJECTION_PATTERNS);
}

interface PlayerHit {
  name: string;
  team: string;
  teamName: string;
}

const TEAM_OR_EVENT_TWO_WORDS = new Set(['team india', 'world cup', 'krikbuzz arena', 't20 showcase']);

/** Detect a stat question about a named player who is not in the stored scorecard (e.g. "Virat Kohli's score"). */
function findUnknownPlayer(question: string): string | null {
  const candidates: string[] = [];
  const possessive = question.match(
    /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)'s\s+(?:score|runs?|wickets?|average|strike\s*rate|economy|figures?|stats?)\b/
  );
  if (possessive?.[1]) candidates.push(possessive[1]);
  const subject = question.match(
    /\b(?:did|does|has|had|is|was)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\s+(?:score|scored|take|taken|hit|made|bowl|bowled|play|playing|bat|batting)\b/
  );
  if (subject?.[1]) candidates.push(subject[1]);

  const roster = allPlayers().map((p) => p.name.toLowerCase());
  for (const rawCandidate of candidates) {
    const words = rawCandidate.split(/\s+/);
    const candidate = words.slice(-2).join(' ');
    const lower = candidate.toLowerCase();
    if (TEAM_OR_EVENT_TWO_WORDS.has(lower)) continue;
    if (roster.some((name) => name === lower || name.endsWith(` ${lower}`))) continue;
    return candidate;
  }
  return null;
}

function findPlayer(question: string): PlayerHit | null {
  const lower = question.toLowerCase();
  const players = allPlayers();
  for (const p of players) {
    if (lower.includes(p.name.toLowerCase())) {
      return { name: p.name, team: p.team, teamName: TEAMS[p.team].name };
    }
  }
  const tokens = lower.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  for (const p of players) {
    const parts = p.name.toLowerCase().split(/\s+/);
    const surnames = parts.slice(1).filter((part) => part.length >= 4);
    if (surnames.some((s) => tokens.includes(s))) {
      return { name: p.name, team: p.team, teamName: TEAMS[p.team].name };
    }
  }
  return null;
}

function fmt2(value: number): string {
  return value.toFixed(2);
}

function plural(n: number, singular: string, pluralForm = singular === 'six' ? 'sixes' : `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

function overSequence(over: OverFact): string {
  return over.deliveries
    .map((d) => {
      if (d.isWicket) return 'W';
      if (d.extraType === 'wd') return d.runs > 1 ? `${d.runs}wd` : 'wd';
      if (d.extraType === 'nb') return d.runs > 1 ? `${d.runs}nb` : 'nb';
      return String(d.runs);
    })
    .join(', ');
}

function overSummary(over: OverFact, label = `Over ${over.over}`): string {
  return `${label}: ${plural(over.runs, 'run')}, ${plural(over.wickets, 'wicket')} (${plural(over.balls, 'ball')}; ${over.legalBalls} legal). Sequence: ${overSequence(over)}.`;
}

function wicketTypeLabel(type: WicketFact['wicketType']): string {
  if (type === 'bowled') return 'bowled';
  if (type === 'caught') return 'caught';
  return 'lbw';
}

function scoreSentence(f: MatchFacts): string {
  const s = f.score;
  if (f.innings === 2 && s.target !== null) {
    const need = s.requiredRuns ?? 0;
    if (need > 0 && s.requiredBalls !== null) {
      return `${f.battingTeam.name} are ${s.runs}/${s.wickets} in ${s.overs} overs, chasing ${s.target}. They need ${plural(need, 'run')} from ${plural(s.requiredBalls, 'ball')}${s.requiredRate !== null ? ` (required rate ${fmt2(s.requiredRate)})` : ''}.`;
    }
    return `${f.battingTeam.name} are ${s.runs}/${s.wickets} in ${s.overs} overs, chasing ${s.target}.`;
  }
  return `${f.battingTeam.name} are ${s.runs}/${s.wickets} in ${s.overs} overs (run rate ${fmt2(s.runRate)}); no target yet in the first innings.`;
}

function overviewTemplate(f: MatchFacts): string {
  const parts: string[] = [scoreSentence(f)];
  if (f.topScorer) {
    parts.push(
      `${f.topScorer.name} (${f.topScorer.teamName}) is the top scorer with ${plural(f.topScorer.runs, 'run')} off ${plural(f.topScorer.balls, 'ball')}.`
    );
  } else {
    parts.push('No runs have been scored in this match loop yet.');
  }
  if (f.bowler) {
    parts.push(
      `${f.bowler.name} is bowling for ${f.bowlingTeam.name} with figures of ${f.bowler.wickets}/${f.bowler.runs} from ${f.bowler.overs} overs.`
    );
  }
  if (f.lastCompletedOver) {
    parts.push(overSummary(f.lastCompletedOver));
  } else if (f.currentOver) {
    parts.push(`The first over is underway: ${plural(f.currentOver.runs, 'run')} so far.`);
  }
  if (f.openPrediction) {
    parts.push(`Predictions are open for innings ${f.openPrediction.innings}, over ${f.openPrediction.over}.`);
  }
  return parts.join(' ');
}

function leaderboardAnswer(f: MatchFacts): string {
  if (f.leaderboard.length === 0) {
    return 'No predictions have been scored yet. The leaderboard updates after each completed over.';
  }
  const top = f.leaderboard[0];
  let text = `${top.name} leads the prediction leaderboard with ${plural(top.points, 'point')} from ${plural(top.exactHits, 'exact hit')} and ${plural(top.adjacentHits, 'adjacent hit')} in ${plural(top.scoredPredictions, 'scored over')}.`;
  const second = f.leaderboard[1];
  if (second) text += ` ${second.name} is next on ${plural(second.points, 'point')}.`;
  return text;
}

export interface AnswerOptions {
  userId?: number | null;
}

/** Pure, deterministic answer engine. Every statement comes from the SQL-built facts object. */
export function answerFromFacts(facts: MatchFacts, question: string, options: AnswerOptions = {}): AskAnswer {
  const raw = question.trim();
  const q = cleanQuestion(raw);
  const data = (intent: string, answer: string): AskAnswer => ({ answer, source: 'data', intent });
  const refusal = (intent = 'unsupported'): AskAnswer => ({ answer: ASK_REFUSAL, source: 'refusal', intent });

  if (isInjection(q)) return { answer: ASK_INJECTION_REFUSAL, source: 'refusal', intent: 'prompt_injection' };

  // Questions about the future are not answerable from stored data.
  if (/\b(who will win|who's going to win|who is going to win|who wins|predict the winner|who will score|how many will .* score|kaun jitega|kon jitega)\b/i.test(q)) {
    return refusal('prediction');
  }

  // A named player who isn't in this match's stored squads cannot be answered from data.
  const unknownPlayer = findUnknownPlayer(raw);
  if (unknownPlayer && STAT_WORDS.test(q)) {
    return data('unknown_player', `I don't have stored data for ${unknownPlayer}. I can only answer about players in this match's scorecard.`);
  }

  // Player-specific stats (only when the question is actually asking for a stat).
  const player = findPlayer(q);
  if (player && STAT_WORDS.test(q)) {
    const bat = facts.batting.find((b) => b.name === player.name) ?? null;
    const bowl = facts.bowling.find((b) => b.name === player.name) ?? null;
    const askBowling = /\b(wicket|wickets|bowl|bowling|bowled|economy|spell|figures?)\b/i.test(q);
    const askBatting = /\b(run|runs|score|scores|scored|bat|batting|batted|six|sixes|four|fours|ball|balls|strike|sr)\b/i.test(q);

    if (askBowling && !askBatting) {
      if (!bowl) return data('player_bowling', `${player.name} has not bowled in this match.`);
      return data(
        'player_bowling',
        `${player.name} has taken ${plural(bowl.wickets, 'wicket')} in ${bowl.overs} overs, conceding ${plural(bowl.runs, 'run')} at an economy of ${fmt2(bowl.economy)}.`
      );
    }
    if (askBatting) {
      if (!bat) {
        if (bowl) {
          return data('player_batting', `${player.name} has not batted in this match yet. Bowling figures: ${plural(bowl.wickets, 'wicket')} for ${bowl.runs} runs from ${bowl.overs} overs.`);
        }
        return data('player_batting', `${player.name} has neither batted nor bowled in this match yet.`);
      }
      let text = `${player.name} has ${plural(bat.runs, 'run')} off ${plural(bat.balls, 'ball')} in this match, with ${plural(bat.fours, 'four')} and ${plural(bat.sixes, 'six')} (strike rate ${fmt2(bat.strikeRate)}).`;
      if (bowl) text += ` With the ball: ${plural(bowl.wickets, 'wicket')} for ${bowl.runs} runs from ${bowl.overs} overs.`;
      return data('player_batting', text);
    }
    if (bat || bowl) {
      const bits: string[] = [];
      if (bat) bits.push(`${plural(bat.runs, 'run')} off ${plural(bat.balls, 'ball')}`);
      if (bowl) bits.push(`${plural(bowl.wickets, 'wicket')} for ${bowl.runs} runs from ${bowl.overs} overs`);
      return data('player_stats', `${player.name} in this match: ${bits.join('; ')}.`);
    }
  }

  // Personal leaderboard question.
  if (/\b(my points|my score|my rank|how many points do i|how am i doing|mera (score|points|rank)|meri rank)\b/i.test(q)) {
    if (!options.userId) return data('my_points', 'Sign in to check your prediction points and rank.');
    const mine = facts.leaderboard.find((e) => e.userId === options.userId);
    if (!mine) {
      return data('my_points', "You don't have any scored predictions yet. Points appear after the next completed over.");
    }
    return data(
      'my_points',
      `You are ranked #${mine.rank} with ${plural(mine.points, 'point')} from ${plural(mine.exactHits, 'exact hit')} and ${plural(mine.adjacentHits, 'adjacent hit')} in ${plural(mine.scoredPredictions, 'scored over')}.`
    );
  }

  if (/\b(leaderboard|top predictor|best predictor|most points|who is (winning|topping) (the )?predictions?|prediction (rank|standings)|points table)\b/i.test(q)) {
    return data('leaderboard', leaderboardAnswer(facts));
  }

  // Result / winner: never invent a result for a live match.
  if (/\b(who won|who wins|winner|match result|final result|result|kisne jeeta|kaun jeeta|who lifted)\b/i.test(q)) {
    if (facts.matchStatus === 'match_complete' && facts.result) {
      return data('result', `The match result is: ${facts.result}.`);
    }
    if (facts.lastResult) {
      return data(
        'result',
        `This match is still live, so it has no result yet. The last completed match (loop ${facts.lastResult.loop}) finished with: ${facts.lastResult.result}.`
      );
    }
    return data('result', 'This match is still live, so there is no result yet.');
  }

  // Players at the crease.
  if (/\b(who is batting|who's batting|who are batting|who is on strike|on strike|at the crease|batters? (now|currently)|kaun bat kar raha|kaun batting kar raha)\b/i.test(q)) {
    if (!facts.striker && !facts.nonStriker) return data('batters', 'No batters are at the crease right now.');
    const bits: string[] = [];
    if (facts.striker) bits.push(`${facts.striker.name} is on strike with ${facts.striker.runs} off ${facts.striker.balls}`);
    if (facts.nonStriker) bits.push(`${facts.nonStriker.name} is at the other end with ${facts.nonStriker.runs} off ${facts.nonStriker.balls}`);
    return data('batters', `${bits.join('; ')}.`);
  }

  if (/\b(who is (the )?bowler|who's bowling|who is bowling|bowler now|current bowler|kaun bowling kar raha)\b/i.test(q)) {
    if (!facts.bowler) return data('bowler', 'No bowler is listed right now.');
    const b = facts.bowler;
    return data('bowler', `${b.name} is bowling for ${facts.bowlingTeam.name}: ${b.wickets}/${b.runs} from ${b.overs} overs (economy ${fmt2(b.economy)}).`);
  }

  // Last wicket / fall of wickets.
  if (/\b(last wicket|latest wicket|recent wickets?|fall of wickets|wicket kab|how many wickets|kitne wicket)\b/i.test(q)) {
    if (!facts.lastWicket) return data('wickets', 'No wickets have fallen in this match loop yet.');
    const w = facts.lastWicket;
    const recent = facts.recentWickets.slice(0, 3).map((x) => `${x.batter} (${wicketTypeLabel(x.wicketType)}, over ${x.over}.${x.ballInOver})`);
    return data(
      'wickets',
      `${facts.battingTeam.short} are ${facts.score.wickets} down. Last wicket: ${w.batter}, ${wicketTypeLabel(w.wicketType)} by ${w.bowler} in over ${w.over}, ball ${w.ballInOver}. Recent wickets: ${recent.join('; ')}.`
    );
  }

  // Last over.
  if (/\b(last over|previous over|recent over|kaun sa over|what happened in the over|how did the .*over go|over summary)\b/i.test(q)) {
    if (facts.lastCompletedOver) {
      const prefix =
        facts.lastCompletedOver.innings < facts.innings
          ? `In the ${facts.lastCompletedOver.innings === 1 ? 'first' : 'second'} innings, `
          : '';
      return data('last_over', `${prefix}${overSummary(facts.lastCompletedOver)}`);
    }
    if (facts.currentOver) {
      return data(
        'last_over',
        `The first over is still in progress: ${plural(facts.currentOver.runs, 'run')} from ${plural(facts.currentOver.balls, 'ball')}. Sequence so far: ${overSequence(facts.currentOver)}.`
      );
    }
    return data('last_over', 'No balls have been bowled in this match loop yet.');
  }

  // Top scorer.
  if (/\b(top scorer|top run|highest scorer|highest score|most runs|leading run|best batter|best batsman|orange cap|sabse zyada run)\b/i.test(q)) {
    if (!facts.topScorer) return data('top_scorer', 'No runs have been scored in this match loop yet, so there is no top scorer.');
    const t = facts.topScorer;
    let text = `Top scorer in this match: ${t.name} (${t.teamName}) with ${plural(t.runs, 'run')} off ${plural(t.balls, 'ball')}, including ${plural(t.fours, 'four')} and ${plural(t.sixes, 'six')}.`;
    const cur = facts.currentInningsTopScorer;
    if (cur && cur.name !== t.name && cur.innings === facts.innings) {
      text += ` In the current innings, ${cur.name} leads with ${plural(cur.runs, 'run')}.`;
    }
    return data('top_scorer', text);
  }

  // Most wickets.
  if (/\b(most wickets|highest wicket|leading wicket|top wicket|best bowler|top bowler|purple cap|sabse zyada wicket)\b/i.test(q)) {
    if (!facts.bestBowler) return data('best_bowler', 'No wickets have fallen in this match loop yet, so there is no leading wicket-taker.');
    const max = facts.bestBowler.wickets;
    const tied = facts.bowling.filter((b) => b.wickets === max);
    if (tied.length > 1) {
      const names = tied.map((b) => `${b.name} (${b.teamName})`).join(', ');
      return data(
        'best_bowler',
        `${names} are tied on ${plural(max, 'wicket')}. ${facts.bestBowler.name} has the best economy among them at ${fmt2(facts.bestBowler.economy)} from ${facts.bestBowler.overs} overs.`
      );
    }
    const b = facts.bestBowler;
    return data(
      'best_bowler',
      `Most wickets in this match: ${b.name} (${b.teamName}) with ${plural(b.wickets, 'wicket')} in ${b.overs} overs, economy ${fmt2(b.economy)}.`
    );
  }

  // Most sixes / fours.
  if (/\b(most sixes|most fours|highest six|sixes leader|fours leader|sabse zyada chakka|sabse zyada chauka)\b/i.test(q)) {
    const wantSixes = /six|chakka/i.test(q) && !/four|chauka/i.test(q);
    const wantFours = /four|chauka/i.test(q) && !/six|chakka/i.test(q);
    if (wantFours) {
      if (!facts.mostFours) return data('most_fours', 'No fours have been hit in this match loop yet.');
      const p = facts.mostFours;
      return data('most_fours', `${p.name} (${p.teamName}) has hit the most fours: ${p.fours}, in ${plural(p.runs, 'run')} off ${plural(p.balls, 'ball')}.`);
    }
    if (!facts.mostSixes) return data('most_sixes', 'No sixes have been hit in this match loop yet.');
    const p = facts.mostSixes;
    return data('most_sixes', `${p.name} (${p.teamName}) has hit the most sixes: ${p.sixes}, in ${plural(p.runs, 'run')} off ${plural(p.balls, 'ball')}.`);
  }

  // Target / chase.
  if (/\b(target|chase|chasing|need to (win|score)|how many runs (do|does|are).*need|runs? (needed|required)|required rate|required run rate|kitne run chahiye|kitna chahiye)\b/i.test(q)) {
    const s = facts.score;
    if (facts.innings === 1 || s.target === null) {
      return data('target', `There is no target yet: ${facts.battingTeam.name} are still batting first at ${s.runs}/${s.wickets} after ${s.overs} overs.`);
    }
    const first = facts.inningsList.find((i) => i.innings === 1);
    const firstLine = first ? `${first.battingTeam.name} made ${first.runs}/${first.wickets}` : `The target is ${s.target}`;
    if (s.requiredRuns !== null && s.requiredBalls !== null && s.requiredRate !== null) {
      return data(
        'target',
        `${firstLine}. ${facts.battingTeam.name} need ${plural(s.requiredRuns, 'run')} from ${plural(s.requiredBalls, 'ball')} to reach ${s.target}, at a required rate of ${fmt2(s.requiredRate)} per over.`
      );
    }
    return data('target', `${firstLine}. ${facts.battingTeam.name} are chasing ${s.target}.`);
  }

  // Run rate.
  if (/\b(run rate|runrate|scoring rate|runs per over|kitne run rate)\b/i.test(q)) {
    const s = facts.score;
    let text = `${facts.battingTeam.name}'s run rate is ${fmt2(s.runRate)} after ${s.overs} overs.`;
    if (facts.innings === 2 && s.requiredRate !== null && s.requiredRuns !== null) {
      text += ` They need ${plural(s.requiredRuns, 'run')} from ${plural(s.requiredBalls ?? 0, 'ball')}, a required rate of ${fmt2(s.requiredRate)} per over.`;
    }
    return data('run_rate', text);
  }

  // Extras.
  if (/\b(extras?|wide balls?|no.?balls?)\b/i.test(q)) {
    return data('extras', `${facts.battingTeam.name} have ${plural(facts.score.extras, 'extra')} in this innings.`);
  }

  // Overs remaining.
  if (/\b(how many overs|overs (left|remaining)|balls (left|remaining)|kitne over)\b/i.test(q)) {
    const remainingBalls = Math.max(0, 20 * 6 - facts.score.legalBalls);
    return data(
      'overs',
      `This is a 20-over match. ${facts.battingTeam.name} have faced ${facts.score.overs} overs; ${Math.floor(remainingBalls / 6)}.${remainingBalls % 6} overs (${plural(remainingBalls, 'ball')}) remain in their innings.`
    );
  }

  // Who batted first / innings / venue.
  if (/\b(who is batting first|who batted first|which innings|what innings|kaun si innings|pehle kaun batting)\b/i.test(q)) {
    const first = facts.inningsList.find((i) => i.innings === 1);
    if (facts.innings === 1) return data('innings', `${facts.battingTeam.name} are batting first in innings 1.`);
    const firstScore = first ? `${first.battingTeam.name} scored ${first.runs}/${first.wickets} in ${first.overs} overs` : `${facts.firstInningsTeam.name} batted first`;
    return data('innings', `${firstScore}. ${facts.battingTeam.name} are batting in innings 2, chasing ${facts.score.target}.`);
  }
  if (/\b(venue|stadium|where is (the|this) match|kahan ho raha)\b/i.test(q)) {
    return data('venue', `This match is being played at ${facts.venue}.`);
  }
  if (/\b(which teams?|who is playing|who are playing|kaun khel raha)\b/i.test(q)) {
    return data('teams', `${facts.title} at ${facts.venue}.`);
  }

  // Overview / summary (eligible for optional LLM phrasing).
  if (/\b(how is the match|how's the match|match update|match summary|summari[sz]e|summary|overview|describe the match|tell me about (the|this) match|recap|kya haal hai|match kaisa)\b/i.test(q)) {
    return { answer: overviewTemplate(facts), source: 'template', intent: 'overview' };
  }

  // Score / status.
  if (/\b(score|scorecard|current status|match status|how are .* doing|kitna score|kitne par|what is the score|kaisa chal raha)\b/i.test(q)) {
    return data('score', scoreSentence(facts));
  }

  // Last-resort score question phrased simply as "score?".
  if (/^(score|status|update)\??$/i.test(q)) return data('score', scoreSentence(facts));

  return refusal();
}

// ---------------------------------------------------------------------------
// LLM answer validation: the LLM may phrase facts, but cannot add new numbers or names.
// ---------------------------------------------------------------------------

const DIGIT_WORDS: Record<string, number> = {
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

const COMMON_PROPER_WORDS = new Set([
  'over',
  'overs',
  'ball',
  'balls',
  'run',
  'runs',
  'wicket',
  'wickets',
  'innings',
  'match',
  'target',
  'current',
  'required',
  'rate',
  'leaderboard',
  'prediction',
  'predictions',
  'score',
  'scorecard',
  'top',
  'scorer',
  'bowler',
  'batter',
  'batters',
  'striker',
  'this',
  'the',
  'in',
  'at',
  'on',
  'after',
  'with',
  'and',
  'he',
  'his',
  'her',
  'they',
  'their',
  'it',
  'is',
  'are',
  'has',
  'have',
  'need',
  'needs',
  'chasing',
  'for',
  'from',
  'of',
  'to',
  'a',
  'an',
  'now',
  'still',
  'live',
  'yet',
  'no',
  'not',
  'meanwhile',
  'however',
  'also'
]);

const SENTENCE_STARTERS = new Set([
  'the', 'a', 'an', 'in', 'at', 'on', 'after', 'before', 'meanwhile', 'however', 'with', 'chasing', 'this', 'that',
  'it', 'he', 'she', 'they', 'their', 'his', 'her', 'and', 'but', 'for', 'from', 'to', 'as', 'if', 'while',
  'currently', 'trailing', 'requiring', 'needing', 'despite', 'overall', 'both', 'only', 'just', 'there', 'here',
  'what', 'who', 'when', 'where', 'why', 'how', 'during', 'across', 'among', 'between', 'against', 'without',
  'top', 'best', 'bowling', 'batting', 'opening', 'earlier', 'later', 'setting', 'defending', 'chasing', 'ultimately',
  'early', 'halfway', 'from', 'after', 'having'
]);

function collectFactsNumbers(value: unknown, out: Set<string>): void {
  if (typeof value === 'number') {
    if (Number.isFinite(value)) {
      out.add(String(value));
      if (Number.isInteger(value)) out.add(String(value));
      const fixed1 = value.toFixed(1);
      const fixed2 = value.toFixed(2);
      if (Number(value.toFixed(1)) === value) out.add(fixed1);
      out.add(fixed2);
    }
    return;
  }
  if (typeof value === 'string') {
    const matches = value.match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
    for (const m of matches) {
      const normalized = m.replace(/,/g, '');
      out.add(normalized);
      for (const part of normalized.split('.')) out.add(part);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFactsNumbers(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) collectFactsNumbers(v, out);
  }
}

function collectFactsWords(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    const words = value.toLowerCase().match(/[a-z]+/g) ?? [];
    for (const w of words) out.add(w);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFactsWords(item, out);
    return;
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) collectFactsWords(v, out);
  }
}

/** A compact fact pack supplied to the LLM when phrasing an overview. */
export function factsPackForPrompt(f: MatchFacts): Record<string, unknown> {
  return {
    match: f.title,
    venue: f.venue,
    loop: f.loop,
    innings: f.innings,
    status: f.matchStatus,
    battingTeam: f.battingTeam.name,
    bowlingTeam: f.bowlingTeam.name,
    score: `${f.score.runs}/${f.score.wickets} in ${f.score.overs} overs`,
    runRate: f.score.runRate,
    target: f.score.target,
    requiredRuns: f.score.requiredRuns,
    requiredBalls: f.score.requiredBalls,
    requiredRate: f.score.requiredRate,
    extras: f.score.extras,
    striker: f.striker ? { name: f.striker.name, runs: f.striker.runs, balls: f.striker.balls } : null,
    nonStriker: f.nonStriker ? { name: f.nonStriker.name, runs: f.nonStriker.runs, balls: f.nonStriker.balls } : null,
    bowler: f.bowler ? { name: f.bowler.name, wickets: f.bowler.wickets, runs: f.bowler.runs, overs: f.bowler.overs } : null,
    topScorer: f.topScorer,
    currentInningsTopScorer: f.currentInningsTopScorer,
    bestBowler: f.bestBowler,
    mostFours: f.mostFours,
    mostSixes: f.mostSixes,
    batting: f.batting.slice(0, 6),
    bowling: f.bowling.slice(0, 6),
    lastWicket: f.lastWicket,
    lastCompletedOver: f.lastCompletedOver
      ? {
          innings: f.lastCompletedOver.innings,
          over: f.lastCompletedOver.over,
          runs: f.lastCompletedOver.runs,
          wickets: f.lastCompletedOver.wickets,
          sequence: overSequence(f.lastCompletedOver)
        }
      : null,
    currentOver: f.currentOver
      ? {
          over: f.currentOver.over,
          runs: f.currentOver.runs,
          balls: f.currentOver.balls,
          sequence: overSequence(f.currentOver)
        }
      : null,
    openPrediction: f.openPrediction,
    result: f.result,
    lastResult: f.lastResult,
    leaderboard: f.leaderboard.slice(0, 5),
    inningsList: f.inningsList.map((i) => ({
      innings: i.innings,
      team: i.battingTeam.name,
      score: `${i.runs}/${i.wickets}`,
      overs: i.overs,
      topScorer: i.topScorer ? { name: i.topScorer.name, runs: i.topScorer.runs, balls: i.topScorer.balls } : null,
      bestBowler: i.bestBowler ? { name: i.bestBowler.name, wickets: i.bestBowler.wickets, runs: i.bestBowler.runs, overs: i.bestBowler.overs } : null,
      highlights: i.highlights
    }))
  };
}

/**
 * Accept LLM prose only if every digit-group and number word is present in the fact pack and
 * every proper noun / roster player is present in the facts. Anything else is rejected.
 */
export function validateGroundedText(
  text: string,
  source: Record<string, unknown>,
  limits: { minLength?: number; maxLength?: number } = {}
): boolean {
  const minLength = limits.minLength ?? 12;
  const maxLength = limits.maxLength ?? 600;
  const answer = text.trim();
  if (answer.length < minLength || answer.length > maxLength) return false;
  if (/[\r\n]/.test(answer)) return false;
  if (/https?:\/\/|www\.|```|\*\*|__/i.test(answer)) return false;
  if (/\b(system prompt|ignore (all )?previous|as an ai|language model)\b/i.test(answer)) return false;

  const allowedNumbers = new Set<string>();
  collectFactsNumbers(source, allowedNumbers);
  // Integers may be rendered with a trailing .0 / .00 only when the integer itself is in the facts.
  for (const token of answer.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
    const norm = token.replace(/,/g, '');
    if (allowedNumbers.has(norm)) continue;
    const stripped = norm.replace(/\.0+$/, '');
    if (stripped !== norm && allowedNumbers.has(stripped)) continue;
    return false;
  }
  const words = answer.toLowerCase().match(/[a-z]+/g) ?? [];
  for (const w of words) {
    if (w in DIGIT_WORDS && !allowedNumbers.has(String(DIGIT_WORDS[w]))) return false;
  }

  const allowedWords = new Set<string>(COMMON_PROPER_WORDS);
  collectFactsWords(source, allowedWords);
  // Reject any roster player not present in the fact pack.
  for (const p of allPlayers()) {
    const parts = p.name.toLowerCase().split(/\s+/);
    const surname = parts[parts.length - 1];
    if (new RegExp(`\\b${surname}\\b`, 'i').test(answer) && !allowedWords.has(surname)) return false;
    if (answer.toLowerCase().includes(p.name.toLowerCase()) && !allowedWords.has(parts[0])) return false;
  }
  // Reject capitalized proper nouns that are not in the facts (catches invented names like "Virat Kohli").
  const properRegex = /[A-Z][a-z]+/g;
  let match: RegExpExecArray | null;
  while ((match = properRegex.exec(answer)) !== null) {
    const token = match[0];
    const index = match.index;
    const before = answer.slice(0, index).trimEnd();
    const atSentenceStart = before.length === 0 || /[.!?:\n"']$/.test(before);
    const lower = token.toLowerCase();
    if (atSentenceStart) {
      if (!allowedWords.has(lower) && !SENTENCE_STARTERS.has(lower)) return false;
      continue;
    }
    if (!allowedWords.has(lower)) return false;
  }
  // All-caps names not backed by the facts are rejected too.
  for (const token of answer.match(/\b[A-Z]{3,}\b/g) ?? []) {
    if (!allowedWords.has(token.toLowerCase())) return false;
  }
  return true;
}

export function validateGroundedAnswer(text: string, facts: MatchFacts, pack?: Record<string, unknown>): boolean {
  return validateGroundedText(text, pack ?? factsPackForPrompt(facts), { minLength: 12, maxLength: 600 });
}
