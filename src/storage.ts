import type { Mode } from '../shared/engine';

/** A run waiting to reach the server, for example after losing the connection. */
export interface PendingRun {
  runId: string;
  taps: string;
  at: number;
}

export interface Saved {
  sound: boolean;
  vibration: boolean;
  /** null follows the device setting. */
  calm: boolean | null;
  mode: Mode;
  best: Record<'classic' | 'relaxed', number>;
  games: number;
  token: string | null;
  pending: PendingRun[];
  /** Proves that a sign-in coming back was started here. */
  signIn: string | null;
}

const KEY = 'afterglow';
const DEFAULTS: Saved = {
  sound: true, vibration: true, calm: null, mode: 'classic',
  best: { classic: 0, relaxed: 0 }, games: 0, token: null, pending: [], signIn: null,
};

function read(): Saved {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>;
    return { ...DEFAULTS, ...stored, best: { ...DEFAULTS.best, ...stored.best }, pending: [...(stored.pending ?? [])] };
  } catch {
    // Storage can be blocked or damaged. Play on with defaults.
    return structuredClone(DEFAULTS);
  }
}

export const saved: Saved = read();

export function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    // Private browsing or full storage: this visit still works, it just is not remembered.
  }
}
