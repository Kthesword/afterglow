import { applyD1Migrations, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FinishedRun, Leaderboard, NewPlayer, Profile, StartedRun, Stats } from '../../shared/api';
import { type Mode, PAD_COUNT, createPattern } from '../../shared/engine';
import worker from '../src/index';
import { removeStaleRuns, streakOf } from '../src/store';

const ORIGIN = 'https://kthesword.github.io';
const NOON = Date.parse('2027-03-10T12:00:00Z');
let address = 0;

beforeAll(async () => {
  const { TEST_MIGRATIONS } = env as unknown as { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
  await applyD1Migrations(env.DB, TEST_MIGRATIONS);
});
beforeEach(async () => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  await env.DB.batch(
    ['DELETE FROM runs', 'DELETE FROM players', 'DELETE FROM daily', 'UPDATE totals SET players = 0, games = 0']
      .map((sql) => env.DB.prepare(sql)),
  );
});
afterEach(() => vi.useRealTimers());

interface CallOptions { method?: string; token?: string; body?: unknown; headers?: Record<string, string> }

async function call(path: string, { method = 'GET', token, body, headers = {} }: CallOptions = {}) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://api.test${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        'cf-connecting-ip': `test-${address++}`,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      redirect: 'manual',
    }) as Parameters<typeof worker.fetch>[0],
    env,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
const signUp = async () => (await call('/api/players', { method: 'POST' })).json<NewPlayer>();
const start = (token: string, mode: Mode) => call('/api/runs', { method: 'POST', token, body: { mode } });
const finish = (token: string, runId: string, taps: string) =>
  call(`/api/runs/${runId}/finish`, { method: 'POST', token, body: { taps } });

/** Taps that clear `rounds` rounds and then miss. */
function tapsFor(seed: number, rounds: number): string {
  const p = createPattern(seed);
  let taps = '';
  for (let r = 1; r <= rounds; r++) taps += p.slice(0, r).join('');
  return taps + ((p[0]! + 1) % PAD_COUNT);
}
async function play(token: string, mode: Mode, rounds: number): Promise<FinishedRun> {
  const run = await (await start(token, mode)).json<StartedRun>();
  vi.setSystemTime(Date.now() + 10 * 60_000);
  const response = await finish(token, run.runId, tapsFor(run.seed, rounds));
  expect(response.status).toBe(200);
  return response.json();
}
const errorOf = async (response: Response) => (await response.json<{ error: string }>()).error;

describe('players', () => {
  it('counts each new player once and stores only a hash of the token', async () => {
    const a = await signUp();
    await signUp();
    expect(a.profile.name).toMatch(/^\w+ \w+ \d\d$/);
    const stats = await (await call('/api/stats')).json<Stats>();
    expect(stats).toEqual({ players: 2, activeToday: 2, games: 0, best: 0, online: 0 });
    const row = await env.DB.prepare('SELECT token_hash FROM players').first<{ token_hash: string }>();
    expect(row!.token_hash).not.toBe(a.token);
  });

  it('drops players from the daily figure after 24 hours', async () => {
    await signUp();
    vi.setSystemTime(NOON + 25 * 3_600_000);
    const stats = await (await call('/api/stats')).json<Stats>();
    expect(stats).toMatchObject({ players: 1, activeToday: 0 });
  });

  it('rejects missing, malformed and unknown tokens', async () => {
    for (const token of [undefined, 'nope', '0'.repeat(64)]) {
      expect((await call('/api/me', { token })).status).toBe(401);
    }
  });

  it('picks a new name', async () => {
    const { token } = await signUp();
    // Browsers send an empty body rather than none.
    for (const body of [undefined, '']) {
      const response = await call('/api/me/name', { method: 'POST', token, body });
      expect(response.status).toBe(200);
      expect(await (await call('/api/me', { token })).json<Profile>()).toEqual(await response.json());
    }
  });

  it('deletes everything about a player', async () => {
    const { token } = await signUp();
    await play(token, 'classic', 3);
    expect((await call('/api/me', { method: 'DELETE', token })).status).toBe(204);
    expect((await call('/api/me', { token })).status).toBe(401);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM runs').first('n')).toBe(0);
    expect((await (await call('/api/stats')).json<Stats>()).players).toBe(1);
  });
});

describe('runs', () => {
  it('scores a run on the server', async () => {
    const { token } = await signUp();
    expect(await play(token, 'classic', 5)).toEqual({ score: 5, best: 5, isBest: true, rank: 1 });
    expect(await play(token, 'classic', 3)).toEqual({ score: 3, best: 5, isBest: false, rank: 1 });
    expect(await (await call('/api/me', { token })).json()).toMatchObject({ games: 2, best: 5, average: 4, rank: 1 });
    expect(await (await call('/api/stats')).json()).toMatchObject({ games: 2, best: 5 });
  });

  it('refuses runs that are too fast, malformed or late', async () => {
    const { token } = await signUp();
    const run = await (await start(token, 'classic')).json<StartedRun>();
    const taps = tapsFor(run.seed, 5);
    expect(await errorOf(await finish(token, run.runId, taps))).toBe('too_fast');
    vi.setSystemTime(NOON + 60_000);
    expect(await errorOf(await finish(token, run.runId, `${taps}0`))).toBe('invalid_run');
    expect(await errorOf(await finish(token, run.runId, 'x'))).toBe('invalid_run');
    expect((await finish(token, run.runId, '0'.repeat(20_000))).status).toBe(413);
    vi.setSystemTime(NOON + 7 * 3_600_000);
    expect((await finish(token, run.runId, taps)).status).toBe(410);
  });

  it('counts a run once even when it is handed in twice', async () => {
    const { token } = await signUp();
    const run = await (await start(token, 'classic')).json<StartedRun>();
    vi.setSystemTime(NOON + 60_000);
    const responses = await Promise.all([1, 2].map(() => finish(token, run.runId, tapsFor(run.seed, 4))));
    for (const r of responses) expect(await r.json()).toMatchObject({ score: 4, isBest: true });
    // A later call cannot improve the stored score.
    expect(await (await finish(token, run.runId, tapsFor(run.seed, 5))).json()).toMatchObject({ score: 4 });
    expect((await (await call('/api/stats')).json<Stats>()).games).toBe(1);
  });

  it("does not accept another player's run", async () => {
    const [a, b] = [await signUp(), await signUp()];
    const run = await (await start(a.token, 'classic')).json<StartedRun>();
    expect((await finish(b.token, run.runId, '')).status).toBe(404);
  });

  it('keeps relaxed runs off the boards', async () => {
    const { token } = await signUp();
    expect((await play(token, 'relaxed', 6)).rank).toBeNull();
    expect((await (await call('/api/leaderboard?board=all')).json<Leaderboard>()).entries).toEqual([]);
  });

  it('checks the request body', async () => {
    const { token } = await signUp();
    expect((await call('/api/runs', { method: 'POST', token, body: '{' })).status).toBe(400);
    expect((await call('/api/runs', { method: 'POST', token, body: [] })).status).toBe(400);
    expect((await call('/api/runs', { method: 'POST', token, body: { mode: 'x' } })).status).toBe(400);
  });
});

describe('daily challenge', () => {
  it('gives everyone the same pattern and one attempt', async () => {
    const [a, b] = [await signUp(), await signUp()];
    const runA = await (await start(a.token, 'daily')).json<StartedRun>();
    const runB = await (await start(b.token, 'daily')).json<StartedRun>();
    expect(runA.seed).toBe(runB.seed);
    // A retry straight away resumes the same run; later the attempt is spent.
    expect((await (await start(a.token, 'daily')).json<StartedRun>()).runId).toBe(runA.runId);
    vi.setSystemTime(NOON + 60_000);
    expect(await errorOf(await start(a.token, 'daily'))).toBe('daily_played');
    await finish(b.token, runB.runId, tapsFor(runB.seed, 2));
    expect(await errorOf(await start(b.token, 'daily'))).toBe('daily_played');
    expect(await (await call('/api/me', { token: b.token })).json()).toMatchObject({
      dailyPlayed: true, dailyScore: 2, streak: 1,
    });
  });

  it('changes the pattern and grows the streak the next day', async () => {
    const { token } = await signUp();
    await play(token, 'daily', 2);
    vi.setSystemTime(NOON + 24 * 3_600_000);
    expect(await (await call('/api/me', { token })).json()).toMatchObject({ streak: 1, dailyPlayed: false });
    await play(token, 'daily', 2);
    expect(await (await call('/api/me', { token })).json()).toMatchObject({ streak: 2, dailyPlayed: true });
    const { results } = await env.DB.prepare('SELECT DISTINCT seed FROM daily').all();
    expect(results).toHaveLength(2);
  });

  it('works out streaks with gaps', () => {
    expect(streakOf([], NOON)).toBe(0);
    expect(streakOf(['2027-03-10', '2027-03-09', '2027-03-07'], NOON)).toBe(2);
    expect(streakOf(['2027-03-08'], NOON)).toBe(0);
  });
});

describe('leaderboard', () => {
  it('lists each player once by best score, earliest first on ties', async () => {
    const [a, b, c] = [await signUp(), await signUp(), await signUp()];
    await play(a.token, 'classic', 4);
    await play(b.token, 'classic', 7);
    await play(b.token, 'classic', 2);
    await play(c.token, 'classic', 4);
    const { entries } = await (await call('/api/leaderboard?board=all', { token: c.token })).json<Leaderboard>();
    expect(entries.map((e) => [e.rank, e.name, e.score, e.you])).toEqual([
      [1, b.profile.name, 7, false],
      [2, a.profile.name, 4, false],
      [3, c.profile.name, 4, true],
    ]);
  });

  it('separates the week from all time', async () => {
    const { token } = await signUp();
    await play(token, 'classic', 9);
    vi.setSystemTime(NOON + 8 * 24 * 3_600_000);
    const board = async (name: string) =>
      (await (await call(`/api/leaderboard?board=${name}`)).json<Leaderboard>()).entries.length;
    expect(await board('week')).toBe(0);
    expect(await board('all')).toBe(1);
    expect((await call('/api/leaderboard?board=nope')).status).toBe(400);
  });

  it('adds your own row when you are outside the top 20', async () => {
    for (let i = 0; i < 21; i++) {
      await env.DB.batch([
        env.DB.prepare('INSERT INTO players VALUES (?, ?, ?, 0, 0)').bind(`p${i}`, `h${i}`, `Player ${i}`),
        env.DB.prepare(`INSERT INTO runs VALUES (?, ?, 'classic', '2027-03-10', 1, 0, ?, 50)`).bind(`r${i}`, `p${i}`, i),
      ]);
    }
    const { token } = await signUp();
    await play(token, 'classic', 1);
    const { entries } = await (await call('/api/leaderboard', { token })).json<Leaderboard>();
    expect(entries).toHaveLength(21);
    expect(entries.at(-1)).toMatchObject({ rank: 22, you: true });
  });
});

describe('protection', () => {
  it('limits sign-ups from one address', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await call('/api/players', { method: 'POST', headers: { 'cf-connecting-ip': 'same' } });
      statuses.push(r.status);
    }
    expect(statuses.filter((s) => s === 201)).toHaveLength(10);
    expect(statuses.at(-1)).toBe(429);
  });

  it('answers only the game and local development across origins', async () => {
    const header = async (origin: string) =>
      (await call('/api/health', { headers: { origin } })).headers.get('access-control-allow-origin');
    expect(await header(ORIGIN)).toBe(ORIGIN);
    expect(await header('http://localhost:5173')).toBe('http://localhost:5173');
    expect(await header('https://evil.example')).toBeNull();
    expect(await header('http://localhost.evil.example:80')).toBeNull();
    const pre = await call('/api/me', { method: 'OPTIONS' });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-methods')).toContain('DELETE');
  });

  it('handles unknown addresses and sends visitors to the game', async () => {
    expect((await call('/api/nope')).status).toBe(404);
    const home = await call('/');
    expect(home.status).toBe(302);
    expect(home.headers.get('location')).toBe(env.GAME_URL);
  });

  it('clears stale unfinished runs but keeps finished ones', async () => {
    const { token } = await signUp();
    await start(token, 'classic');
    await play(token, 'classic', 1);
    expect(await removeStaleRuns(env.DB, Date.now() + 7 * 3_600_000)).toBe(1);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM runs').first('n')).toBe(1);
  });
});

describe('live presence', () => {
  it('counts open connections and checks where they come from', async () => {
    const headers = { upgrade: 'websocket' };
    expect((await call('/api/live')).status).toBe(426);
    expect((await call('/api/live', { headers: { ...headers, origin: 'https://evil.example' } })).status).toBe(403);

    const sockets: WebSocket[] = [];
    for (let i = 0; i < 2; i++) {
      const response = await call('/api/live', { headers });
      expect(response.status).toBe(101);
      response.webSocket!.accept();
      sockets.push(response.webSocket!);
    }
    expect((await (await call('/api/stats')).json<Stats>()).online).toBe(2);
    sockets[0]!.close(1000);
    await vi.waitFor(async () => {
      expect((await (await call('/api/stats')).json<Stats>()).online).toBe(1);
    });
    sockets[1]!.close(1000);
  });
});
