import type {
  Board, BoardEntry, FinishedRun, Leaderboard, Profile, Provider, StartedRun, Stats,
} from '../../shared/api';
import { type Mode, replay } from '../../shared/engine';
import { createName } from '../../shared/names';
import { hash, randomKey } from './crypto';
import { HttpError } from './http';
import { acceptName } from './moderation';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A run must be handed in within this time. */
const RUN_LIFETIME = 6 * HOUR;
/** Asking for the daily again this soon returns the same run, so a dropped reply costs nothing. */
const DAILY_RESUME = 30_000;
/** Allowance for timers that fire slightly early. */
const CLOCK_TOLERANCE = 0.95;
const BOARD_SIZE = 20;

export interface Player {
  id: string;
  name: string;
}

export function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]!;
}

export async function createPlayer(db: D1Database, now: number): Promise<{ token: string; player: Player }> {
  const token = randomKey();
  const player: Player = { id: crypto.randomUUID(), name: createName() };
  await db.batch([
    db
      .prepare('INSERT INTO players (id, token_hash, name, created_at, last_played) VALUES (?, ?, ?, ?, ?)')
      .bind(player.id, await hash(token), player.name, now, now),
    db.prepare('UPDATE totals SET players = players + 1 WHERE id = 1'),
  ]);
  return { token, player };
}

export async function authenticate(db: D1Database, request: Request): Promise<Player> {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  const player =
    token &&
    (await db
      .prepare(`SELECT id, name FROM players
                WHERE token_hash = ?1 OR id = (SELECT player_id FROM sessions WHERE token_hash = ?1)`)
      .bind(await hash(token))
      .first<Player>());
  if (!player) throw new HttpError(401, 'unknown_player', 'This player is not known here.');
  return player;
}

/** Uses the wanted name if it is acceptable, or picks a random one if there is none. */
export async function renamePlayer(db: D1Database, player: Player, wanted: unknown, now: number): Promise<Profile> {
  const name = wanted === undefined ? createName() : acceptName(wanted);
  await db.prepare('UPDATE players SET name = ? WHERE id = ?').bind(name, player.id).run();
  return getProfile(db, { ...player, name }, now);
}

/** Removes the player, every run and every connected account. Totals are plain counts and stay as they are. */
export async function deletePlayer(db: D1Database, player: Player): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM runs WHERE player_id = ?').bind(player.id),
    db.prepare('DELETE FROM identities WHERE player_id = ?').bind(player.id),
    db.prepare('DELETE FROM sessions WHERE player_id = ?').bind(player.id),
    db.prepare('DELETE FROM players WHERE id = ?').bind(player.id),
  ]);
}

async function dailySeed(db: D1Database, day: string): Promise<number> {
  await db.prepare('INSERT OR IGNORE INTO daily (day, seed) VALUES (?, ?)').bind(day, randomSeed()).run();
  const row = await db.prepare('SELECT seed FROM daily WHERE day = ?').bind(day).first<{ seed: number }>();
  return row!.seed;
}

export async function startRun(
  db: D1Database, player: Player, mode: Mode, now: number,
): Promise<StartedRun> {
  const day = dayOf(now);
  const seed = mode === 'daily' ? await dailySeed(db, day) : randomSeed();
  const runId = crypto.randomUUID();
  const [inserted] = await db.batch([
    // The unique index allows one daily run per player per day.
    db
      .prepare(
        `INSERT OR IGNORE INTO runs (id, player_id, mode, day, seed, started_at) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(runId, player.id, mode, day, seed, now),
    db.prepare('UPDATE players SET last_played = ? WHERE id = ?').bind(now, player.id),
  ]);
  if (inserted!.meta.changes > 0) return { runId, mode, seed };

  const existing = await db
    .prepare(`SELECT id, started_at, finished_at FROM runs WHERE player_id = ? AND day = ? AND mode = 'daily'`)
    .bind(player.id, day)
    .first<{ id: string; started_at: number; finished_at: number | null }>();
  if (existing && existing.finished_at === null && now - existing.started_at < DAILY_RESUME) {
    return { runId: existing.id, mode, seed };
  }
  throw new HttpError(409, 'daily_played', 'You have already played today. A new pattern arrives at midnight UTC.');
}

export async function finishRun(
  db: D1Database, player: Player, runId: string, taps: string, now: number,
): Promise<FinishedRun> {
  const run = await db
    .prepare('SELECT mode, day, seed, started_at, finished_at, score FROM runs WHERE id = ? AND player_id = ?')
    .bind(runId, player.id)
    .first<{
      mode: Mode; day: string; seed: number; started_at: number; finished_at: number | null; score: number | null;
    }>();
  if (!run) throw new HttpError(404, 'unknown_run', 'That run does not exist.');

  // Handing in the same run twice (after a dropped reply) returns the stored result.
  if (run.finished_at !== null) {
    return summarise(db, player, runId, run.mode, run.day, run.score ?? 0, now);
  }

  const elapsed = now - run.started_at;
  if (elapsed > RUN_LIFETIME) throw new HttpError(410, 'run_expired', 'That run took too long to hand in.');
  const result = replay(run.mode, run.seed, taps);
  if (!result) throw new HttpError(422, 'invalid_run', 'That run does not follow the rules.');
  if (elapsed < result.minimumMs * CLOCK_TOLERANCE) {
    throw new HttpError(422, 'too_fast', 'That run finished faster than its pattern plays.');
  }

  // Both statements check the run is still open, so two simultaneous calls count once.
  await db.batch([
    db
      .prepare(
        `UPDATE totals SET games = games + 1
         WHERE id = 1 AND EXISTS (SELECT 1 FROM runs WHERE id = ? AND finished_at IS NULL)`,
      )
      .bind(runId),
    db
      .prepare('UPDATE runs SET finished_at = ?, score = ? WHERE id = ? AND finished_at IS NULL')
      .bind(now, result.score, runId),
  ]);
  return summarise(db, player, runId, run.mode, run.day, result.score, now);
}

async function summarise(
  db: D1Database, player: Player, runId: string, mode: Mode, day: string, score: number, now: number,
): Promise<FinishedRun> {
  const previous = await db
    .prepare('SELECT COALESCE(MAX(score), 0) AS best FROM runs WHERE player_id = ? AND mode = ? AND finished_at IS NOT NULL AND id <> ?')
    .bind(player.id, mode, runId)
    .first<{ best: number }>();
  const best = Math.max(score, previous!.best);
  const board: Board | null = mode === 'daily' ? 'daily' : mode === 'classic' ? 'all' : null;
  return {
    score,
    best,
    isBest: score > previous!.best,
    rank: board && best > 0 ? await rankOf(db, player.id, board, mode === 'daily' ? day : dayOf(now), now) : null,
  };
}

/**
 * Which runs a board counts. Each player appears once, with their best score;
 * whoever got there first wins a tie.
 */
function boardFilter(board: Board, day: string, now: number): { where: string; params: (string | number)[] } {
  if (board === 'daily') {
    return { where: `mode = 'daily' AND day = ? AND finished_at IS NOT NULL AND score > 0`, params: [day] };
  }
  if (board === 'week') {
    return { where: `mode = 'classic' AND finished_at >= ? AND score > 0`, params: [now - 7 * DAY] };
  }
  return { where: `mode = 'classic' AND finished_at IS NOT NULL AND score > 0`, params: [] };
}

const rankedSql = (where: string) => `
  WITH best AS (
    SELECT player_id, score, finished_at,
           ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY score DESC, finished_at) AS n
    FROM runs WHERE ${where}
  ), ranked AS (
    SELECT player_id, score, ROW_NUMBER() OVER (ORDER BY score DESC, finished_at, player_id) AS rank
    FROM best WHERE n = 1
  )`;

async function rankOf(
  db: D1Database, playerId: string, board: Board, day: string, now: number,
): Promise<number | null> {
  const { where, params } = boardFilter(board, day, now);
  const row = await db
    .prepare(`${rankedSql(where)} SELECT rank FROM ranked WHERE player_id = ?`)
    .bind(...params, playerId)
    .first<{ rank: number }>();
  return row?.rank ?? null;
}

/** The top of a board, plus the player's own row when they are further down. */
export async function getLeaderboard(
  db: D1Database, board: Board, playerId: string | null, now: number,
): Promise<Leaderboard> {
  const { where, params } = boardFilter(board, dayOf(now), now);
  const { results } = await db
    .prepare(
      `${rankedSql(where)}
       SELECT ranked.rank, ranked.score, ranked.player_id, players.name
       FROM ranked JOIN players ON players.id = ranked.player_id
       WHERE ranked.rank <= ? OR ranked.player_id = ?
       ORDER BY ranked.rank`,
    )
    .bind(...params, BOARD_SIZE, playerId ?? '')
    .all<{ rank: number; score: number; player_id: string; name: string }>();
  const entries: BoardEntry[] = results.map((row) => ({
    rank: row.rank,
    name: row.name,
    score: row.score,
    you: row.player_id === playerId,
  }));
  return { board, entries };
}

export async function getProfile(db: D1Database, player: Player, now: number): Promise<Profile> {
  const today = dayOf(now);
  const [summary, dailies, identities] = await db.batch([
    db
      .prepare(
        `SELECT COUNT(*) AS games,
                COALESCE(MAX(CASE WHEN mode = 'classic' THEN score END), 0) AS best,
                COALESCE(AVG(score), 0) AS average
         FROM runs WHERE player_id = ? AND finished_at IS NOT NULL`,
      )
      .bind(player.id),
    db
      .prepare(`SELECT day, score FROM runs WHERE player_id = ? AND mode = 'daily' ORDER BY day DESC LIMIT 400`)
      .bind(player.id),
    db.prepare('SELECT provider FROM identities WHERE player_id = ? ORDER BY created_at').bind(player.id),
  ]);
  const totals = summary!.results[0] as { games: number; best: number; average: number };
  const days = dailies!.results as { day: string; score: number | null }[];
  const todayRun = days.find((d) => d.day === today);
  return {
    name: player.name,
    games: totals.games,
    best: totals.best,
    average: Math.round(totals.average * 10) / 10,
    streak: streakOf(days.map((d) => d.day), now),
    dailyPlayed: todayRun !== undefined,
    dailyScore: todayRun?.score ?? null,
    rank: totals.best > 0 ? await rankOf(db, player.id, 'all', today, now) : null,
    connections: (identities!.results as { provider: Provider }[]).map((row) => row.provider),
  };
}

/** Counts back from today, or from yesterday while today is still open. */
export function streakOf(days: readonly string[], now: number): number {
  const played = new Set(days);
  let cursor = played.has(dayOf(now)) ? now : now - DAY;
  let streak = 0;
  while (played.has(dayOf(cursor))) {
    streak += 1;
    cursor -= DAY;
  }
  return streak;
}

export async function getStats(db: D1Database, online: number, now: number): Promise<Stats> {
  const row = await db
    .prepare(
      `SELECT players, games,
              (SELECT COUNT(*) FROM players WHERE last_played >= ?) AS activeToday,
              (SELECT COALESCE(MAX(score), 0) FROM runs WHERE mode = 'classic' AND finished_at IS NOT NULL) AS best
       FROM totals WHERE id = 1`,
    )
    .bind(now - DAY)
    .first<Omit<Stats, 'online'>>();
  return { ...row!, online };
}

/** Deletes unfinished runs that can no longer be handed in. Dailies stay, as they hold the attempt. */
export async function removeStaleRuns(db: D1Database, now: number): Promise<number> {
  const result = await db
    .prepare(`DELETE FROM runs WHERE finished_at IS NULL AND mode <> 'daily' AND started_at < ?`)
    .bind(now - RUN_LIFETIME)
    .run();
  return result.meta.changes;
}
