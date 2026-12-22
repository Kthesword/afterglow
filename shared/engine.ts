/**
 * Afterglow's rules. The browser plays with this file and the server replays
 * finished runs with the same file, so a score only counts if both agree.
 */

export const PAD_COUNT = 6;
/** Clearing this many rounds finishes the run with a perfect score. */
export const MAX_ROUNDS = 100;

export type Mode = 'classic' | 'relaxed' | 'daily';
export const MODES: readonly Mode[] = ['classic', 'relaxed', 'daily'];

export function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value);
}

/** Small deterministic generator (mulberry32) returning floats in [0, 1). */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The full pattern for a seed. A pad never lights more than twice in a row. */
export function createPattern(seed: number, length = MAX_ROUNDS): number[] {
  const random = createRandom(seed);
  const pattern: number[] = [];
  while (pattern.length < length) {
    const pad = Math.floor(random() * PAD_COUNT);
    const n = pattern.length;
    if (n >= 2 && pattern[n - 1] === pad && pattern[n - 2] === pad) continue;
    pattern.push(pad);
  }
  return pattern;
}

export interface Tempo {
  /** How long a petal stays lit, in ms. */
  on: number;
  /** Dark time between petals, in ms. */
  gap: number;
}

/**
 * Playback speed for a round. The floor keeps every mode under three flashes
 * per second, the usual photosensitivity limit.
 */
export function tempoFor(mode: Mode, round: number): Tempo {
  const step = Math.max(0, round - 1);
  if (mode === 'relaxed') {
    return { on: Math.max(420, 680 - step * 12), gap: Math.max(160, 240 - step * 4) };
  }
  return { on: Math.max(235, 520 - step * 18), gap: Math.max(105, 180 - step * 5) };
}

/** Time needed to show a round's pattern, in ms. */
export function playbackMs(mode: Mode, round: number): number {
  const { on, gap } = tempoFor(mode, round);
  return round * (on + gap);
}

export type TapResult = 'correct' | 'round-complete' | 'retry' | 'over' | 'perfect';

/** One run of the game: feed it taps, read back what happened. */
export class Run {
  readonly pattern: readonly number[];
  round = 1;
  /** How many steps of the current round have been repeated so far. */
  position = 0;
  finished = false;
  /** Patterns shown so far, by round. Used to work out the shortest possible run. */
  minimumMs: number;
  private retryAvailable: boolean;

  constructor(
    readonly mode: Mode,
    readonly seed: number,
  ) {
    this.pattern = createPattern(seed);
    this.retryAvailable = mode === 'relaxed';
    this.minimumMs = playbackMs(mode, 1);
  }

  /** Rounds cleared. */
  get score(): number {
    return this.round - 1;
  }

  get canRetry(): boolean {
    return this.retryAvailable;
  }

  /** The steps to show this round. */
  get steps(): readonly number[] {
    return this.pattern.slice(0, this.round);
  }

  get expected(): number {
    return this.pattern[this.position]!;
  }

  tap(pad: number): TapResult {
    if (this.finished) throw new Error('Run is already finished');

    if (pad !== this.expected) {
      if (this.retryAvailable) {
        this.retryAvailable = false;
        this.position = 0;
        this.minimumMs += playbackMs(this.mode, this.round);
        return 'retry';
      }
      this.finished = true;
      return 'over';
    }

    this.position += 1;
    if (this.position < this.round) return 'correct';

    this.position = 0;
    this.round += 1;
    if (this.score >= MAX_ROUNDS) {
      this.finished = true;
      return 'perfect';
    }
    this.retryAvailable = this.mode === 'relaxed';
    this.minimumMs += playbackMs(this.mode, this.round);
    return 'round-complete';
  }
}

/** Longest legal tap record: every round, with every retry used at its last step. */
export const MAX_TAPS = MAX_ROUNDS * (MAX_ROUNDS + 1);

export interface Replay {
  score: number;
  taps: number;
  /** A person cannot finish these taps faster than this. */
  minimumMs: number;
}

/**
 * Replays a tap record such as "0314". Returns null when the record is
 * malformed or continues after the run ended. A record that stops early is an
 * abandoned run and scores the rounds it cleared.
 */
export function replay(mode: Mode, seed: number, record: string): Replay | null {
  if (record.length > MAX_TAPS || !/^[0-5]*$/.test(record)) return null;
  const run = new Run(mode, seed);
  for (const char of record) {
    if (run.finished) return null;
    run.tap(char.charCodeAt(0) - 48);
  }
  // An abandoned run may have stopped before the last pattern was shown.
  const shown =
    !run.finished && run.position === 0
      ? run.minimumMs - playbackMs(mode, run.round)
      : run.minimumMs;
  return { score: run.score, taps: record.length, minimumMs: Math.max(0, shown) };
}
