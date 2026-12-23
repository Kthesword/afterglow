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
  /** Services connected to this player. */
  connections: Provider[];
}

export type Provider = 'google' | 'x' | 'facebook' | 'linkedin' | 'telegram';
export const PROVIDERS: readonly Provider[] = ['google', 'x', 'facebook', 'linkedin', 'telegram'];

/**
 * connected: the account now belongs to the current player.
 * signed-in: this browser now plays as the player the account belongs to.
 * merged: the same, and the results from this browser moved along.
 */
export type SignInResult = 'connected' | 'signed-in' | 'merged';

export interface SignedIn {
  provider: Provider;
  result: SignInResult;
  /** A new key for this browser, or null to keep the current one. */
  token: string | null;
  profile: Profile;
  /** The name on the account, if it can be used here. Offered to the player, never applied unasked. */
  suggestedName: string | null;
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
