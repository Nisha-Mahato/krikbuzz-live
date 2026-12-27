import { describe, expect, it } from 'vitest';
import { normalizeForModeration, wordlistModeration } from '../src/server/moderation';

describe('chat word-list moderation', () => {
  const blocked = [
    'fuck you',
    'You are an IDIOT',
    'what a bitch',
    'f*ck this umpire',
    'F.U.C.K',
    'f u c k',
    'fuuuuck',
    'sh1t decision',
    'b!tch',
    'a$$hole',
    'kill yourself',
    'bhenchod',
    'madarchod',
    'm@darch0d',
    'b h e n c h o d',
    'bhenchooood',
    'chutiya',
    'tu chutiya hai',
    'gaandu',
    'bsdk',
    'bkl',
    'mc',
    'bhosdike',
    'harami',
    'kamine',
    'kutte',
    'suar',
    'lodu',
    'randi',
    'lawda',
    'teri maa ki',
    'teri maa ki chut',
    'भेनचोद',
    'भेन चोद',
    'चूतिया',
    'हरामी',
    'गांडू',
    'मादरचोद',
    'तेरी माँ की'
  ];

  for (const text of blocked) {
    it(`blocks: ${text}`, () => {
      expect(wordlistModeration(text).blocked).toBe(true);
    });
  }

  const allowed = [
    'What a match!',
    'India is playing badly today, but the chase is still on.',
    'The umpire made a bad decision there.',
    'This pitch is a batting belter.',
    'What a six by Arjun Mehta!',
    'LOL that was close, classic cricket.',
    'I love this team so much.',
    'Passing the ball to the keeper, good stop.',
    'Suarez is not playing, mate.',
    'Rohit would have finished that chase.',
    'Let us go India, let us go!',
    'Kya baat hai, kya six mara!',
    'Ye match bahut exciting hai yaar.',
    'Can India chase this? Need 18 off 6.'
  ];

  for (const text of allowed) {
    it(`allows: ${text}`, () => {
      expect(wordlistModeration(text).blocked).toBe(false);
    });
  }

  it('blocks links as spam', () => {
    expect(wordlistModeration('free stream at https://spam.example').blocked).toBe(true);
    expect(wordlistModeration('visit www.spam.example now').blocked).toBe(true);
  });

  it('normalizes leet, punctuation, zero-width characters and case', () => {
    expect(normalizeForModeration('M@d@rCh0d!!')).toContain('madarchod');
    expect(normalizeForModeration('b\u200bhenchod')).toBe('bhenchod');
    expect(normalizeForModeration('  F*ck   YOU ')).toBe('f ck you');
  });

  it('does not flag cricket words that merely contain short letter pairs', () => {
    expect(wordlistModeration('abcd is not a word').blocked).toBe(false);
    expect(wordlistModeration('brand new ball').blocked).toBe(false);
    expect(wordlistModeration('Gandhi was a leader').blocked).toBe(false);
  });
});
