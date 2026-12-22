import { describe, expect, it } from 'vitest';
import {
  MAX_ROUNDS, MAX_TAPS, MODES, PAD_COUNT, Run, createPattern, isMode, playbackMs, replay, tempoFor,
} from '../shared/engine';
import { nameFrom } from '../shared/names';

const wrong = (pad: number) => (pad + 1) % PAD_COUNT;
/** The taps that clear `rounds` rounds without a mistake. */
const perfect = (seed: number, rounds: number) => {
  const p = createPattern(seed);
  let out = '';
  for (let r = 1; r <= rounds; r++) out += p.slice(0, r).join('');
  return out;
};

describe('pattern', () => {
  it('is the same for the same seed and differs between seeds', () => {
    expect(createPattern(42)).toEqual(createPattern(42));
    expect(createPattern(42)).not.toEqual(createPattern(43));
  });

  it('uses every pad evenly and never repeats one three times', () => {
    const counts = new Array(PAD_COUNT).fill(0);
    for (let seed = 0; seed < 300; seed++) {
      const p = createPattern(seed);
      expect(p).toHaveLength(MAX_ROUNDS);
      p.forEach((pad, i) => {
        counts[pad]++;
        expect(i >= 2 && p[i - 1] === pad && p[i - 2] === pad).toBe(false);
      });
    }
    const mean = (300 * MAX_ROUNDS) / PAD_COUNT;
    for (const c of counts) expect(Math.abs(c - mean) / mean).toBeLessThan(0.06);
  });
});

describe('tempo', () => {
  it('speeds up, and stays under three flashes a second', () => {
    for (const mode of MODES) {
      for (let r = 1; r <= MAX_ROUNDS; r++) {
        const { on, gap } = tempoFor(mode, r);
        expect(1000 / (on + gap)).toBeLessThan(3);
        if (r > 1) expect(on).toBeLessThanOrEqual(tempoFor(mode, r - 1).on);
      }
    }
    expect(tempoFor('relaxed', 5).on).toBeGreaterThan(tempoFor('classic', 5).on);
  });
});

describe('run', () => {
  it('grows by one step each round', () => {
    const run = new Run('classic', 7);
    expect(run.steps).toHaveLength(1);
    expect(run.tap(run.expected)).toBe('round-complete');
    expect(run.steps).toHaveLength(2);
    expect(run.tap(run.expected)).toBe('correct');
    expect(run.tap(run.expected)).toBe('round-complete');
    expect(run.score).toBe(2);
  });

  it('ends a classic run on the first mistake', () => {
    const run = new Run('classic', 7);
    run.tap(run.expected);
    expect(run.tap(wrong(run.expected))).toBe('over');
    expect(run.score).toBe(1);
    expect(() => run.tap(0)).toThrow();
  });

  it('gives relaxed one retry per round, renewed each round', () => {
    const run = new Run('relaxed', 7);
    expect(run.tap(wrong(run.expected))).toBe('retry');
    expect(run.canRetry).toBe(false);
    expect(run.tap(run.expected)).toBe('round-complete');
    expect(run.canRetry).toBe(true);
    expect(run.tap(run.expected)).toBe('correct');
    expect(run.tap(wrong(run.expected))).toBe('retry');
    expect(run.position).toBe(0);
    expect(run.tap(wrong(run.expected))).toBe('over');
    expect(run.score).toBe(1);
  });

  it('can be finished perfectly', () => {
    const run = new Run('classic', 99);
    let last;
    while (!run.finished) last = run.tap(run.expected);
    expect(last).toBe('perfect');
    expect(run.score).toBe(MAX_ROUNDS);
  });
});

describe('replay', () => {
  it('scores a finished run', () => {
    const p = createPattern(5);
    const taps = perfect(5, 4) + wrong(p[0]!);
    const result = replay('classic', 5, taps)!;
    expect(result.score).toBe(4);
    const shown = [1, 2, 3, 4, 5].reduce((sum, r) => sum + playbackMs('classic', r), 0);
    expect(result.minimumMs).toBe(shown);
  });

  it('scores an abandoned run by rounds cleared', () => {
    expect(replay('classic', 5, perfect(5, 3))!.score).toBe(3);
    expect(replay('classic', 5, '')).toEqual({ score: 0, taps: 0, minimumMs: 0 });
  });

  it('accepts a perfect run and rejects bad records', () => {
    expect(replay('daily', 1, perfect(1, MAX_ROUNDS))!.score).toBe(MAX_ROUNDS);
    expect(replay('daily', 1, perfect(1, MAX_ROUNDS) + '0')).toBeNull();
    const p = createPattern(5);
    expect(replay('classic', 5, `${wrong(p[0]!)}0`)).toBeNull();
    expect(replay('classic', 5, '9')).toBeNull();
    expect(replay('classic', 5, 'abc')).toBeNull();
    expect(replay('classic', 5, '0'.repeat(MAX_TAPS + 1))).toBeNull();
  });
});

it('recognises modes', () => {
  expect(isMode('daily')).toBe(true);
  expect(isMode('toString')).toBe(false);
  expect(isMode(3)).toBe(false);
});

it('builds readable names', () => {
  expect(nameFrom([0, 21, 32])).toBe('Amber Otter 42');
  expect(nameFrom([4294967295, 4294967295, 4294967295])).toMatch(/^\w+ \w+ \d\d$/);
});
