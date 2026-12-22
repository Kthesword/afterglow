import type {
  ApiError, Board, FinishedRun, Leaderboard, NewPlayer, Profile, StartedRun, Stats,
} from '../shared/api';
import type { Mode } from '../shared/engine';
import { save, saved } from './storage';

const BASE: string =
  import.meta.env.VITE_API_URL ??
  (import.meta.env.DEV ? 'http://localhost:8787' : 'https://afterglow-api.kthesword.workers.dev');

/** The server answered and said no. Anything else (offline, timeout) is a plain Error. */
export class Refused extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

async function send<T>(path: string, method = 'GET', body?: unknown, timeout = 8000): Promise<T> {
  const headers: Record<string, string> = {};
  if (saved.token) headers.authorization = `Bearer ${saved.token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json();
  if (!response.ok) {
    const { error, message } = data as ApiError;
    if (response.status === 401 && saved.token) {
      saved.token = null;
      save();
    }
    throw new Refused(response.status, error, message);
  }
  return data as T;
}

let signingUp: Promise<void> | null = null;

function ensurePlayer(): Promise<void> {
  if (saved.token) return Promise.resolve();
  signingUp ??= send<NewPlayer>('/api/players', 'POST')
    .then(({ token }) => {
      saved.token = token;
      save();
    })
    .finally(() => {
      signingUp = null;
    });
  return signingUp;
}

export const getStats = () => send<Stats>('/api/stats');
export const getLeaderboard = (board: Board) => send<Leaderboard>(`/api/leaderboard?board=${board}`);
export const getProfile = () => send<Profile>('/api/me');
export const rename = () => send<Profile>('/api/me/name', 'POST');

export async function forget(): Promise<void> {
  await send<void>('/api/me', 'DELETE');
  saved.token = null;
  saved.pending = [];
  save();
}

export async function startRun(mode: Mode): Promise<StartedRun> {
  const start = async () => {
    await ensurePlayer();
    return send<StartedRun>('/api/runs', 'POST', { mode }, 5000);
  };
  try {
    return await start();
  } catch (error) {
    // The saved player no longer exists on the server: sign up again, once.
    if (error instanceof Refused && error.status === 401) return start();
    throw error;
  }
}

/** Hands in a run. If the server cannot be reached, it is kept and sent later. */
export async function finishRun(runId: string, taps: string): Promise<FinishedRun> {
  keep(runId, taps);
  const result = await deliver(runId, taps);
  return result;
}

export function keep(runId: string, taps: string): void {
  saved.pending = [...saved.pending.filter((p) => p.runId !== runId), { runId, taps, at: Date.now() }].slice(-10);
  save();
}

async function deliver(runId: string, taps: string): Promise<FinishedRun> {
  const drop = () => {
    saved.pending = saved.pending.filter((p) => p.runId !== runId);
    save();
  };
  try {
    const result = await send<FinishedRun>(`/api/runs/${runId}/finish`, 'POST', { taps });
    drop();
    return result;
  } catch (error) {
    // A definite "no" will not change; busy or broken servers are worth another try.
    if (error instanceof Refused && error.status < 500 && error.status !== 429) drop();
    throw error;
  }
}

export async function deliverPending(): Promise<void> {
  for (const { runId, taps } of [...saved.pending]) {
    if (!saved.token) return;
    await deliver(runId, taps).catch(() => {});
  }
}

/** Keeps the "online now" number current, reconnecting with growing pauses. */
export function watchOnline(onCount: (online: number | null) => void): void {
  let attempts = 0;
  let socket: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const connect = () => {
    clearTimeout(timer);
    if (socket || !navigator.onLine) return;
    const current = new WebSocket(`${BASE.replace(/^http/, 'ws')}/api/live`);
    socket = current;
    const heartbeat = setInterval(() => {
      if (current.readyState === WebSocket.OPEN) current.send('ping');
    }, 45_000);
    current.onmessage = ({ data }) => {
      if (data === 'pong') return;
      attempts = 0;
      onCount((JSON.parse(data as string) as { online: number }).online);
    };
    current.onclose = () => {
      clearInterval(heartbeat);
      socket = null;
      onCount(null);
      attempts += 1;
      timer = setTimeout(connect, Math.min(60_000, 1000 * 2 ** attempts) * (0.7 + Math.random() * 0.6));
    };
  };
  addEventListener('online', connect);
  addEventListener('offline', () => socket?.close());
  connect();
}
