import type { FinishedRun } from '../shared/api';
import { type Mode, Run, tempoFor } from '../shared/engine';
import * as api from './api';
import { save, saved } from './storage';

export type Phase = 'home' | 'loading' | 'watch' | 'play' | 'over';

export interface Outcome {
  mode: Mode;
  score: number;
  /** The petal that was due, or null when the player ended the run. */
  missed: number | null;
  perfect: boolean;
  best: number;
  isBest: boolean;
}

export interface View {
  phase(phase: Phase, run: Run | null): void;
  light(pad: number, ms: number): void;
  progress(done: number, total: number): void;
  cleared(round: number): void;
  retry(): void;
  over(outcome: Outcome): void;
  /** The server's answer, or null when the run could not be ranked. */
  ranked(result: FinishedRun | null): void;
  refused(message: string): void;
}

const PAUSE_BEFORE_PATTERN = 650;
const PAUSE_AFTER_ROUND = 500;
const PAUSE_AFTER_MISTAKE = 900;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const visible = () =>
  document.visibilityState === 'visible'
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        const check = () => {
          if (document.visibilityState !== 'visible') return;
          document.removeEventListener('visibilitychange', check);
          resolve();
        };
        document.addEventListener('visibilitychange', check);
      });

/** Runs one game at a time and tells the view what to show. */
export class Game {
  phase: Phase = 'home';
  private run: Run | null = null;
  private runId: string | null = null;
  private taps = '';
  /** Changes whenever a run starts or ends, so older timers know to stop. */
  private session = 0;

  constructor(private readonly view: View) {
    // Closing the page mid-run still hands in the rounds already cleared.
    addEventListener('pagehide', () => {
      if (this.runId && this.active) api.keep(this.runId, this.taps);
    });
    addEventListener('pageshow', (event) => {
      // Restored from the browser's cache, the run carries on and is handed in when it ends.
      if (event.persisted && this.runId) {
        saved.pending = saved.pending.filter((p) => p.runId !== this.runId);
        save();
      }
    });
  }

  get active(): boolean {
    return this.phase === 'watch' || this.phase === 'play';
  }

  async start(mode: Mode): Promise<void> {
    if (this.active || this.phase === 'loading') return;
    const previous = this.phase;
    const session = ++this.session;
    this.setPhase('loading');

    let seed: number;
    this.runId = null;
    try {
      const started = await api.startRun(mode);
      seed = started.seed;
      this.runId = started.runId;
    } catch (error) {
      if (mode === 'daily') {
        this.setPhase(previous);
        this.view.refused(
          error instanceof api.Refused ? error.message : 'The daily challenge needs a connection. Classic and Relaxed work offline.',
        );
        return;
      }
      // Offline or busy: play on this device without a ranking.
      seed = crypto.getRandomValues(new Uint32Array(1))[0]!;
    }
    this.run = new Run(mode, seed);
    this.taps = '';
    await this.showPattern(session, PAUSE_BEFORE_PATTERN);
  }

  tap(pad: number): void {
    const { run } = this;
    if (this.phase !== 'play' || !run) return;
    const { expected, round } = run;
    this.taps += pad;
    const result = run.tap(pad);

    if (result === 'over') return this.finish(expected, false);
    if (result === 'retry') {
      this.view.retry();
      void this.showPattern(this.session, PAUSE_AFTER_MISTAKE);
      return;
    }
    this.view.light(pad, 220);
    if (result === 'correct') {
      this.view.progress(run.position, round);
      return;
    }
    this.view.progress(round, round);
    if (result === 'perfect') return this.finish(null, true);
    this.view.cleared(round);
    void this.showPattern(this.session, PAUSE_AFTER_ROUND + 350);
  }

  /** Ends the run early, keeping the rounds cleared so far. */
  stop(): void {
    if (this.active) this.finish(null, false);
  }

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.view.phase(phase, this.run);
  }

  private async showPattern(session: number, pause: number): Promise<void> {
    const run = this.run!;
    this.phase = 'watch';
    await sleep(pause);
    for (;;) {
      await visible();
      if (session !== this.session) return;
      this.setPhase('watch');
      this.view.progress(0, run.round);
      if (await this.playSteps(run, session)) break;
      if (session !== this.session) return;
      // The page was hidden part-way through: show the whole pattern again.
      await visible();
      await sleep(PAUSE_BEFORE_PATTERN);
    }
    this.setPhase('play');
  }

  /** Returns false when interrupted. */
  private async playSteps(run: Run, session: number): Promise<boolean> {
    const { on, gap } = tempoFor(run.mode, run.round);
    for (const pad of run.steps) {
      if (session !== this.session || document.visibilityState !== 'visible') return false;
      this.view.light(pad, on);
      await sleep(on + gap);
    }
    return session === this.session && document.visibilityState === 'visible';
  }

  private finish(missed: number | null, perfect: boolean): void {
    const run = this.run!;
    const { runId, taps } = this;
    const session = ++this.session;
    const { mode, score } = run;

    const board = mode === 'daily' ? null : mode;
    const previous = board ? saved.best[board] : 0;
    if (board) saved.best[board] = Math.max(previous, score);
    saved.games += 1;
    save();

    this.setPhase('over');
    this.view.over({
      mode, score, missed, perfect,
      best: Math.max(previous, score),
      isBest: board !== null && score > previous,
    });
    if (!runId) {
      this.view.ranked(null);
      return;
    }
    api.finishRun(runId, taps).then(
      (result) => session === this.session && this.view.ranked(result),
      () => session === this.session && this.view.ranked(null),
    );
  }
}
