/** Shapes that travel between the game and the server. */
import type { Mode } from './engine';

export interface Stats {
  /** Everyone who has ever started a game. */
  players: number;
  /** Players who started a game in the last 24 hours. */
  activeToday: number;
  /** Finished games. */
  games: number;
  /** Best ranked score so far. */
  best: number;
  /** People with the game open right now. */
  online: number;
}

export interface Profile {
  name: string;
  games: number;
  best: number;
  average: number;
  /** Consecutive days with a daily challenge, ending today or yesterday. */
  streak: number;
  dailyPlayed: boolean;
  dailyScore: number | null;
  /** All-time position, or null before the first ranked score. */
  rank: number | null;
}

export interface NewPlayer {
  token: string;
  profile: Profile;
}

export interface StartedRun {
  runId: string;
  mode: Mode;
  seed: number;
}

export interface FinishedRun {
  score: number;
  best: number;
  isBest: boolean;
  /** Position on the board this mode counts towards; null for unranked runs. */
  rank: number | null;
}

export type Board = 'daily' | 'week' | 'all';
export const BOARDS: readonly Board[] = ['daily', 'week', 'all'];

export interface BoardEntry {
  rank: number;
  name: string;
  score: number;
  you: boolean;
}

export interface Leaderboard {
  board: Board;
  entries: BoardEntry[];
}

export interface ApiError {
  error: string;
  message: string;
}
