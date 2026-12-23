import type {
  ApiError, Board, FinishedRun, Leaderboard, NewPlayer, Profile, Provider, SignedIn, StartedRun, Stats,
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
/** Saves a typed name, or picks a random one. */
export const rename = (name?: string) =>
  asPlayer(() => send<Profile>('/api/me/name', 'POST', name === undefined ? undefined : { name }));

export const getProviders = () => send<Provider[]>('/api/auth');

/** Returns the address of the service to continue at. */
export async function startSignIn(provider: Provider): Promise<string> {
  const browser = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  const { url } = await send<{ url: string }>(`/api/auth/${provider}/start`, 'POST', { browser });
  saved.signIn = browser;
  save();
  return url;
}

export async function completeSignIn(code: string): Promise<SignedIn> {
  const browser = saved.signIn ?? '';
  const complete = () => send<SignedIn>('/api/auth/complete', 'POST', { code, browser });
  const result = await complete().catch((error: unknown) => {
    // The player saved here is gone from the server. Its key is now forgotten, so go on without it.
    if (error instanceof Refused && error.status === 401) return complete();
    throw error;
  });
  saved.signIn = null;
  if (result.token) saved.token = result.token;
  save();
  return result;
}

export const disconnect = (provider: Provider) => send<Profile>(`/api/me/connections/${provider}`, 'DELETE');

export async function signOut(): Promise<void> {
  await deliverPending();
  await send<void>('/api/me/sign-out', 'POST');
  saved.token = null;
  saved.pending = [];
  save();
}

export async function forget(): Promise<void> {
  await send<void>('/api/me', 'DELETE');
  saved.token = null;
  saved.pending = [];
  save();
}

/** Does something that needs a player, creating one first if there is none yet. */
async function asPlayer<T>(action: () => Promise<T>): Promise<T> {
  await ensurePlayer();
  try {
    return await action();
  } catch (error) {
    // The saved player no longer exists on the server: sign up again, once.
    if (!(error instanceof Refused && error.status === 401)) throw error;
    await ensurePlayer();
    return action();
  }
}

export const startRun = (mode: Mode) => asPlayer(() => send<StartedRun>('/api/runs', 'POST', { mode }, 5000));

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
