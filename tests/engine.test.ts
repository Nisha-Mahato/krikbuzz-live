import { describe, expect, it } from 'vitest';
import {
  applyBall,
  bucketForRuns,
  createInitialState,
  getOpenPrediction,
  runRateOf,
  scorePrediction,
  scorecardFromState,
  simulateDelivery,
  startNextLoop
} from '../src/server/engine';
import type { ApplyBallEvents, DeliveryInput, SimState, WicketType } from '../src/shared/types';

const dot: DeliveryInput = { batRuns: 0, extraType: null, extraRuns: 0, wicket: null };
const single: DeliveryInput = { batRuns: 1, extraType: null, extraRuns: 0, wicket: null };
const wide: DeliveryInput = { batRuns: 0, extraType: 'wd', extraRuns: 1, wicket: null };
const noBall: DeliveryInput = { batRuns: 0, extraType: 'nb', extraRuns: 1, wicket: null };
const four: DeliveryInput = { batRuns: 4, extraType: null, extraRuns: 0, wicket: null };
const six: DeliveryInput = { batRuns: 6, extraType: null, extraRuns: 0, wicket: null };
const wicket = (type: WicketType = 'bowled'): DeliveryInput => ({
  batRuns: 0,
  extraType: null,
  extraRuns: 0,
  wicket: type
});

interface Step {
  state: SimState;
  events: ApplyBallEvents;
  seq: number;
}

function bowl(state: SimState, delivery: DeliveryInput, seq = 0): Step {
  const applied = applyBall(state, delivery);
  return { state: applied.state, events: applied.events, seq };
}

function bowlMany(state: SimState, delivery: DeliveryInput, count: number): Step {
  let current = state;
  let events: ApplyBallEvents | null = null;
  let seq = 0;
  for (let i = 0; i < count; i += 1) {
    const step = bowl(current, delivery, i + 1);
    current = step.state;
    events = step.events;
    seq = step.seq;
  }
  return { state: current, events: events as ApplyBallEvents, seq };
}

function seededRng(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (1664525 * x + 1013904223) >>> 0;
    return x / 0x100000000;
  };
}

describe('initial state and open prediction', () => {
  it('starts the demo loop with India batting and over 1 open for prediction', () => {
    const state = createInitialState(1);
    expect(state.innings).toBe(1);
    expect(state.battingTeam).toBe('IND');
    expect(state.bowlingTeam).toBe('AUS');
    expect(state.over).toBe(1);
    expect(state.legalBallsInOver).toBe(0);
    expect(state.strikerIndex).toBe(0);
    expect(state.nonStrikerIndex).toBe(1);
    expect(state.bowler).toBe('Adam Foster');
    expect(getOpenPrediction(state)).toEqual({ loop: 1, innings: 1, over: 1 });
  });

  it('alternates the first-batting team on each loop and advances the loop number only on startNextLoop', () => {
    const loop1 = createInitialState(1);
    const loop2 = startNextLoop(loop1);
    expect(loop2.loop).toBe(2);
    expect(loop2.battingTeam).toBe('AUS');
    expect(loop1.loop).toBe(1);
  });

  it('opens the NEXT over once the current over is underway, and locks the current one', () => {
    const state = bowl(createInitialState(1), dot).state;
    expect(getOpenPrediction(state)).toEqual({ loop: 1, innings: 1, over: 2 });
    // Before the first ball of over 1, over 1 itself was open.
    expect(getOpenPrediction(createInitialState(1))?.over).toBe(1);
  });

  it('opens nothing during the final over of an innings', () => {
    let state = createInitialState(1);
    // 19 completed overs (114 legal balls) without losing a wicket.
    for (let i = 0; i < 114; i += 1) state = bowl(state, dot).state;
    expect(state.over).toBe(20);
    expect(getOpenPrediction(state)).toEqual({ loop: 1, innings: 1, over: 20 });
    state = bowl(state, dot).state;
    expect(getOpenPrediction(state)).toBeNull();
  });

  it('opens the new innings over 1 as soon as the first innings ends', () => {
    const after = bowlMany(createInitialState(1), dot, 120);
    expect(after.state.innings).toBe(2);
    expect(getOpenPrediction(after.state)).toEqual({ loop: 1, innings: 2, over: 1 });
  });
});

describe('runs, extras and strike rotation', () => {
  it('credits a single, rotates strike and updates the bowler', () => {
    const state = createInitialState(1);
    const applied = applyBall(state, single);
    expect(applied.ball.runs).toBe(1);
    expect(applied.ball.legal).toBe(true);
    expect(applied.ball.ballInOver).toBe(1);
    expect(applied.ball.batter).toBe('Arjun Mehta');
    expect(applied.state.runs).toBe(1);
    expect(applied.state.totalLegalBalls).toBe(1);
    expect(applied.state.strikerIndex).toBe(1); // Rohan Iyer on strike
    expect(applied.state.nonStrikerIndex).toBe(0);
    expect(applied.state.batting['Arjun Mehta'].runs).toBe(1);
    expect(applied.state.batting['Arjun Mehta'].balls).toBe(1);
    expect(applied.state.bowling['Adam Foster'].balls).toBe(1);
    expect(applied.state.bowling['Adam Foster'].runs).toBe(1);
    // Original input state is not mutated.
    expect(state.runs).toBe(0);
  });

  it('does not rotate strike on two runs or a dot ball', () => {
    const state = createInitialState(1);
    const afterTwo = applyBall(state, { batRuns: 2, extraType: null, extraRuns: 0, wicket: null });
    expect(afterTwo.state.strikerIndex).toBe(0);
    const afterDot = applyBall(afterTwo.state, dot);
    expect(afterDot.state.strikerIndex).toBe(0);
    expect(afterDot.state.batting['Arjun Mehta'].runs).toBe(2);
    expect(afterDot.state.batting['Arjun Mehta'].balls).toBe(2);
  });

  it('scores fours and sixes against the batter and bowler', () => {
    const state = createInitialState(1);
    const afterFour = applyBall(state, four).state;
    expect(afterFour.runs).toBe(4);
    expect(afterFour.batting['Arjun Mehta'].fours).toBe(1);
    expect(afterFour.batting['Arjun Mehta'].sixes).toBe(0);
    const afterSix = applyBall(afterFour, six).state;
    expect(afterSix.runs).toBe(10);
    expect(afterSix.batting['Arjun Mehta'].sixes).toBe(1);
    expect(afterSix.bowling['Adam Foster'].runs).toBe(10);
    expect(afterSix.bowling['Adam Foster'].dots).toBe(0);
  });

  it('treats a wide as one run and an illegal ball (no legal-ball increment, no batter ball faced)', () => {
    const state = createInitialState(1);
    const applied = applyBall(state, wide);
    expect(applied.ball.extraType).toBe('wd');
    expect(applied.ball.legal).toBe(false);
    expect(applied.ball.runs).toBe(1);
    expect(applied.ball.batRuns).toBe(0);
    expect(applied.ball.ballInOver).toBe(1);
    expect(applied.state.runs).toBe(1);
    expect(applied.state.legalBallsInOver).toBe(0);
    expect(applied.state.totalLegalBalls).toBe(0);
    expect(applied.state.extras).toBe(1);
    expect(applied.state.strikerIndex).toBe(0);
    expect(applied.state.batting['Arjun Mehta'].balls).toBe(0);
    expect(applied.state.bowling['Adam Foster'].wides).toBe(1);
    expect(applied.state.bowling['Adam Foster'].balls).toBe(0);
    expect(applied.state.bowling['Adam Foster'].runs).toBe(1);
    expect(applied.events.overEnded).toBe(false);
    expect(applied.scorecard.overs).toBe('0.0');
    expect(applied.scorecard.runRate).toBe(0);
    // Over 1 has not had a legal delivery yet, so over 1 is still the open prediction.
    expect(getOpenPrediction(applied.state)?.over).toBe(1);
  });

  it('treats a no-ball with bat runs as one extra plus bat runs, rotates on odd bat runs and does not count a legal ball', () => {
    const state = createInitialState(1);
    const applied = applyBall(state, { batRuns: 1, extraType: 'nb', extraRuns: 1, wicket: null });
    expect(applied.ball.runs).toBe(2);
    expect(applied.ball.batRuns).toBe(1);
    expect(applied.ball.extras).toBe(1);
    expect(applied.ball.legal).toBe(false);
    expect(applied.state.runs).toBe(2);
    expect(applied.state.extras).toBe(1);
    expect(applied.state.legalBallsInOver).toBe(0);
    expect(applied.state.totalLegalBalls).toBe(0);
    expect(applied.state.batting['Arjun Mehta'].runs).toBe(1);
    expect(applied.state.batting['Arjun Mehta'].balls).toBe(1);
    expect(applied.state.bowling['Adam Foster'].noBalls).toBe(1);
    expect(applied.state.bowling['Adam Foster'].runs).toBe(2);
    expect(applied.state.strikerIndex).toBe(1); // one run off the bat rotated strike
  });

  it('extends the over after a wide or no-ball until six legal balls are bowled', () => {
    let state = createInitialState(1);
    for (let i = 0; i < 5; i += 1) state = bowl(state, dot).state;
    state = bowl(state, wide).state;
    state = bowl(state, noBall).state;
    expect(state.over).toBe(1);
    expect(state.legalBallsInOver).toBe(5);
    expect(state.thisOver).toHaveLength(7);
    const last = applyBall(state, dot);
    expect(last.events.overEnded).toBe(true);
    expect(last.state.over).toBe(2);
    expect(last.state.legalBallsInOver).toBe(0);
    expect(last.state.totalLegalBalls).toBe(6);
    expect(last.ball.thisOver).toHaveLength(8);
    expect(last.ball.thisOver.filter((b) => b.legal)).toHaveLength(6);
    expect(last.state.thisOver).toHaveLength(0);
  });

  it('rejects invalid deliveries', () => {
    const state = createInitialState(1);
    expect(() => applyBall(state, { batRuns: 1, extraType: 'wd', extraRuns: 1, wicket: null })).toThrow();
    expect(() => applyBall(state, { batRuns: 0, extraType: null, extraRuns: 1, wicket: null })).toThrow();
    expect(() => applyBall(state, { batRuns: 3, extraType: null, extraRuns: 0, wicket: 'bowled' })).toThrow();
    expect(() => applyBall(state, { batRuns: 0, extraType: 'nb', extraRuns: 1, wicket: 'bowled' })).toThrow();
  });
});

describe('wickets, over transitions and bowler rotation', () => {
  it('records a wicket, brings in the next batter at the striker end and credits the bowler', () => {
    const applied = applyBall(createInitialState(1), wicket('caught'));
    expect(applied.ball.isWicket).toBe(true);
    expect(applied.ball.wicketType).toBe('caught');
    expect(applied.ball.dismissed).toBe('Arjun Mehta');
    expect(applied.state.wickets).toBe(1);
    expect(applied.state.nextBatterIndex).toBe(3);
    expect(applied.state.strikerIndex).toBe(2); // Vikram Singh walks in
    expect(applied.state.nonStrikerIndex).toBe(1);
    expect(applied.state.batting['Arjun Mehta'].out).toBe(true);
    expect(applied.state.batting['Arjun Mehta'].dismissal).toContain('Adam Foster');
    expect(applied.state.bowling['Adam Foster'].wickets).toBe(1);
    expect(applied.state.bowling['Adam Foster'].balls).toBe(1);
    expect(applied.state.lastWicket).toMatchObject({
      batter: 'Arjun Mehta',
      type: 'caught',
      bowler: 'Adam Foster',
      over: 1,
      ball: 1,
      score: '0/1'
    });
    const card = applied.scorecard;
    expect(card.striker?.name).toBe('Vikram Singh');
    expect(card.nonStriker?.name).toBe('Rohan Iyer');
    expect(card.wickets).toBe(1);
  });

  it('swaps ends at the end of an over and picks an eligible different bowler', () => {
    let state = createInitialState(1);
    const firstBowler = state.bowler;
    // Five dots then a single off the sixth ball.
    for (let i = 0; i < 5; i += 1) state = bowl(state, dot).state;
    expect(state.strikerIndex).toBe(0);
    const lastBall = applyBall(state, single);
    expect(lastBall.events.overEnded).toBe(true);
    expect(lastBall.events.completedOver).toEqual({ innings: 1, over: 1 });
    // Single rotated strike, then end-of-over swap put the original striker back on strike.
    expect(lastBall.state.strikerIndex).toBe(0);
    expect(lastBall.state.nonStrikerIndex).toBe(1);
    expect(lastBall.state.over).toBe(2);
    expect(lastBall.state.legalBallsInOver).toBe(0);
    expect(lastBall.state.lastBowler).toBe(firstBowler);
    expect(lastBall.state.bowler).not.toBe(firstBowler);
    expect(lastBall.state.bowling[firstBowler].balls).toBe(6);
    expect(getOpenPrediction(lastBall.state)).toEqual({ loop: 1, innings: 1, over: 2 });
  });

  it('on a wicket on the last ball, puts the new batter at the non-striker end for the next over', () => {
    let state = createInitialState(1);
    for (let i = 0; i < 5; i += 1) state = bowl(state, dot).state;
    const applied = applyBall(state, wicket('bowled'));
    expect(applied.events.overEnded).toBe(true);
    // Vikram Singh came in at the striker end, then the end-of-over swap moved him to non-striker.
    expect(applied.state.strikerIndex).toBe(1); // Rohan Iyer
    expect(applied.state.nonStrikerIndex).toBe(2); // Vikram Singh
    // The ball snapshot is taken before the end-of-over swap, so it still shows the incoming batter on strike.
    expect(applied.scorecard.striker?.name).toBe('Vikram Singh');
  });

  it('ends the innings on all out and starts the second innings with a target', () => {
    let state = createInitialState(1);
    let events: ApplyBallEvents | null = null;
    for (let i = 0; i < 10; i += 1) {
      const applied = applyBall(state, wicket(i % 2 === 0 ? 'bowled' : 'lbw'));
      state = applied.state;
      events = applied.events;
    }
    expect(events?.inningsEnded).toBe(1);
    expect(events?.matchEnded).toBe(false);
    // Six wickets fell in over 1 (which completed), then four more in over 2 ended the innings.
    expect(events?.completedOver).toEqual({ innings: 1, over: 2 });
    expect(state.innings).toBe(2);
    expect(state.battingTeam).toBe('AUS');
    expect(state.bowlingTeam).toBe('IND');
    expect(state.target).toBe(1);
    expect(state.firstInningsRuns).toBe(0);
    expect(state.firstInningsWickets).toBe(10);
    expect(state.over).toBe(1);
    expect(state.wickets).toBe(0);
    expect(state.batting['Liam Carter']).toBeDefined();
  });

  it('ends the first innings after 20 overs with correct scorecard and target', () => {
    let state = createInitialState(1);
    let lastEvents: ApplyBallEvents | null = null;
    let lastCard = scorecardFromState(state);
    for (let i = 0; i < 120; i += 1) {
      const applied = applyBall(state, single);
      state = applied.state;
      lastEvents = applied.events;
      lastCard = applied.scorecard;
    }
    expect(lastEvents?.overEnded).toBe(true);
    expect(lastEvents?.inningsEnded).toBe(1);
    expect(lastCard.innings).toBe(1);
    expect(lastCard.runs).toBe(120);
    expect(lastCard.wickets).toBe(0);
    expect(lastCard.overs).toBe('20.0');
    expect(lastCard.runRate).toBe(6);
    expect(lastCard.thisOver).toHaveLength(6);
    expect(state.innings).toBe(2);
    expect(state.target).toBe(121);
    expect(state.firstInningsRuns).toBe(120);
    expect(getOpenPrediction(state)).toEqual({ loop: 1, innings: 2, over: 1 });
  });
});

describe('match results', () => {
  it('awards a chase won with wickets in hand', () => {
    let state = createInitialState(1);
    for (let i = 0; i < 120; i += 1) state = bowl(state, single).state; // IND 120/0, target 121
    let lastEvents: ApplyBallEvents | null = null;
    let lastCard = scorecardFromState(state);
    for (let i = 0; i < 21; i += 1) {
      const applied = applyBall(state, six);
      state = applied.state;
      lastEvents = applied.events;
      lastCard = applied.scorecard;
    }
    expect(lastEvents?.matchEnded).toBe(true);
    expect(lastEvents?.inningsEnded).toBe(2);
    expect(state.status).toBe('match_complete');
    expect(state.result).toBe('Australia won by 10 wickets (99 balls remaining)');
    expect(lastCard.innings).toBe(2);
    expect(lastCard.runs).toBe(126);
    expect(lastCard.wickets).toBe(0);
    expect(getOpenPrediction(state)).toBeNull();
  });

  it('awards a defended total by runs', () => {
    let state = createInitialState(1);
    for (let i = 0; i < 120; i += 1) state = bowl(state, single).state; // IND 120
    let lastEvents: ApplyBallEvents | null = null;
    for (let i = 0; i < 120; i += 1) {
      const applied = applyBall(state, dot); // AUS 0/0
      state = applied.state;
      lastEvents = applied.events;
    }
    expect(lastEvents?.matchEnded).toBe(true);
    expect(state.status).toBe('match_complete');
    expect(state.result).toBe('India won by 120 runs');
    expect(state.runs).toBe(0);
    expect(state.innings).toBe(2);
  });

  it('handles a tie', () => {
    let state = createInitialState(1);
    for (let i = 0; i < 120; i += 1) state = bowl(state, single).state; // IND 120
    for (let i = 0; i < 20; i += 1) state = bowl(state, six).state; // AUS 120
    let lastEvents: ApplyBallEvents | null = null;
    for (let i = 0; i < 100; i += 1) {
      const applied = applyBall(state, dot);
      state = applied.state;
      lastEvents = applied.events;
    }
    expect(lastEvents?.matchEnded).toBe(true);
    expect(state.result).toBe('Match tied');
    expect(state.runs).toBe(120);
  });
});

describe('run rate and prediction scoring helpers', () => {
  it('computes run rate = runs * 6 / legal balls', () => {
    expect(runRateOf(0, 0)).toBe(0);
    expect(runRateOf(12, 6)).toBe(12);
    expect(runRateOf(52, 36)).toBe(8.67);
    expect(runRateOf(1, 1)).toBe(6);
  });

  it('maps runs to the correct bucket at both boundaries', () => {
    expect(bucketForRuns(0)).toBe('0-5');
    expect(bucketForRuns(5)).toBe('0-5');
    expect(bucketForRuns(6)).toBe('6-10');
    expect(bucketForRuns(10)).toBe('6-10');
    expect(bucketForRuns(11)).toBe('11+');
    expect(bucketForRuns(25)).toBe('11+');
  });

  it('awards 10 for an exact bucket, 3 for an adjacent one and 0 otherwise', () => {
    expect(scorePrediction('0-5', 4)).toBe(10);
    expect(scorePrediction('6-10', 6)).toBe(10);
    expect(scorePrediction('11+', 15)).toBe(10);
    expect(scorePrediction('6-10', 5)).toBe(3);
    expect(scorePrediction('0-5', 6)).toBe(3);
    expect(scorePrediction('11+', 10)).toBe(3);
    expect(scorePrediction('6-10', 11)).toBe(3);
    expect(scorePrediction('0-5', 11)).toBe(0);
    expect(scorePrediction('11+', 5)).toBe(0);
  });
});

describe('simulator invariants', () => {
  it('simulates thousands of legal deliveries without corrupting state', () => {
    const rng = seededRng(20261227);
    let state = createInitialState(1);
    let completedInnings = 0;
    let maxWickets = 0;
    for (let i = 0; i < 3000; i += 1) {
      if (state.status === 'match_complete') {
        state = startNextLoop(state);
      }
      const { delivery } = simulateDelivery(rng);
      const applied = applyBall(state, delivery);
      const next = applied.state;
      expect(next.runs).toBeGreaterThanOrEqual(0);
      expect(next.wickets).toBeLessThanOrEqual(10);
      expect(next.legalBallsInOver).toBeGreaterThanOrEqual(0);
      // A completed match can finish on the sixth legal ball of an over; live/next-innings states reset to 0..5.
      expect(next.legalBallsInOver).toBeLessThanOrEqual(next.status === 'match_complete' ? 6 : 5);
      expect(next.totalLegalBalls).toBeLessThanOrEqual(120);
      expect(next.over).toBeGreaterThanOrEqual(1);
      expect(next.over).toBeLessThanOrEqual(20);
      maxWickets = Math.max(maxWickets, next.wickets);
      if (applied.events.inningsEnded) completedInnings += 1;
      // Every finished innings must have transitioned cleanly.
      if (applied.events.inningsEnded === 1 && !applied.events.matchEnded) {
        expect(next.innings).toBe(2);
        expect(next.target).toBe((next.firstInningsRuns ?? 0) + 1);
        expect(next.totalLegalBalls).toBe(0);
      }
      state = next;
    }
    expect(completedInnings).toBeGreaterThan(0);
    expect(maxWickets).toBeGreaterThanOrEqual(0);
  });

  it('simulateDelivery produces only valid deliveries across the random range', () => {
    for (let i = 0; i <= 100; i += 1) {
      const value = i / 100;
      const { delivery } = simulateDelivery(() => Math.min(value, 0.999999));
      expect(delivery.batRuns).toBeGreaterThanOrEqual(0);
      expect(['wd', 'nb', null]).toContain(delivery.extraType);
      if (delivery.extraType === null) expect([0, 1, 2, 3, 4, 6]).toContain(delivery.batRuns);
      // A valid delivery must be accepted by the scorer.
      expect(() => applyBall(createInitialState(1), delivery)).not.toThrow();
    }
  });
});
