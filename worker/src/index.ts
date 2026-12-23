import { type Board, BOARDS } from '../../shared/api';
import { MAX_TAPS, isMode } from '../../shared/engine';
import { HttpError, errorResponse, isAllowedOrigin, json, preflight, readJson, withCors } from './http';
import * as accounts from './accounts';
import { availableProviders, isProvider } from './providers';
import * as store from './store';

export { Presence } from './presence';

const presence = (env: Env) => env.PRESENCE.getByName('global');

async function limit(limiter: RateLimit, key: string): Promise<void> {
  const { success } = await limiter.limit({ key });
  if (!success) {
    throw new HttpError(429, 'slow_down', 'Too many requests. Try again in a minute.', { 'retry-after': '60' });
  }
}

async function route(request: Request, env: Env, url: URL): Promise<Response> {
  const { DB: db } = env;
  const now = Date.now();
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const endpoint = `${request.method} ${path}`;
  // Used only as a short-lived rate-limit key; addresses are never stored.
  const address = request.headers.get('cf-connecting-ip') ?? 'local';

  if (endpoint === 'GET /') return Response.redirect(env.GAME_URL, 302);
  await limit(env.REQUEST_LIMIT, address);

  switch (endpoint) {
    case 'GET /api/health': {
      await db.prepare('SELECT 1').first();
      return json({ ok: true });
    }
    case 'GET /api/stats':
      return json(await store.getStats(db, await presence(env).count(), now));

    case 'GET /api/live': {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        throw new HttpError(426, 'websocket_only', 'Connect to this address with a WebSocket.');
      }
      if (!isAllowedOrigin(request.headers.get('origin'), env.ALLOWED_ORIGINS)) {
        throw new HttpError(403, 'origin', 'This address only serves the game.');
      }
      return presence(env).fetch(request);
    }
    case 'POST /api/players': {
      await limit(env.SIGNUP_LIMIT, address);
      const { token, player } = await store.createPlayer(db, now);
      return json({ token, profile: await store.getProfile(db, player, now) }, 201);
    }

    case 'GET /api/me':
      return json(await store.getProfile(db, await store.authenticate(db, request), now));

    case 'DELETE /api/me':
      await store.deletePlayer(db, await store.authenticate(db, request));
      return new Response(null, { status: 204 });

    case 'POST /api/me/name': {
      const player = await store.authenticate(db, request);
      // Without a body, a random name is picked.
      const { name } = await readJson(request, 512, {});
      return json(await store.renamePlayer(db, player, name, now));
    }
    case 'POST /api/me/sign-out':
      await accounts.signOut(db, await store.authenticate(db, request), request);
      return new Response(null, { status: 204 });

    case 'GET /api/auth':
      return json(availableProviders(env));

    case 'POST /api/auth/complete': {
      const player = request.headers.has('authorization') ? await store.authenticate(db, request) : null;
      const { code, browser } = await readJson(request, 512);
      return json(await accounts.completeSignIn(db, player, code, browser, now));
    }

    case 'GET /api/leaderboard': {
      const board = url.searchParams.get('board') ?? 'all';
      if (!(BOARDS as readonly string[]).includes(board)) {
        throw new HttpError(400, 'bad_board', 'Choose the daily, week or all board.');
      }
      const player = request.headers.has('authorization') ? await store.authenticate(db, request) : null;
      return json(await store.getLeaderboard(db, board as Board, player?.id ?? null, now));
    }
    case 'POST /api/runs': {
      const player = await store.authenticate(db, request);
      const { mode } = await readJson(request, 256);
      if (!isMode(mode)) throw new HttpError(400, 'bad_mode', 'Choose classic, relaxed or daily.');
      return json(await store.startRun(db, player, mode, now), 201);
    }
  }

  const finish = /^POST \/api\/runs\/([0-9a-f-]{36})\/finish$/.exec(endpoint);
  if (finish) {
    const player = await store.authenticate(db, request);
    const { taps } = await readJson(request, MAX_TAPS + 64);
    if (typeof taps !== 'string') throw new HttpError(400, 'bad_taps', 'Send the taps as text.');
    return json(await store.finishRun(db, player, finish[1]!, taps, now));
  }

  const auth = /^(GET|POST) \/api\/auth\/([a-z]+)\/(start|callback)$/.exec(endpoint);
  if (auth && isProvider(auth[2]!)) {
    if (auth[1] === 'GET' && auth[3] === 'callback') return accounts.finishAtService(env, url, auth[2], now);
    if (auth[1] === 'POST' && auth[3] === 'start') {
      await limit(env.SIGNUP_LIMIT, `auth:${address}`);
      const origin = request.headers.get('origin');
      if (!isAllowedOrigin(origin, env.ALLOWED_ORIGINS)) throw new HttpError(403, 'origin', 'This address only serves the game.');
      const { browser } = await readJson(request, 512);
      // Development copies of the game get their players back too.
      const returnTo = new URL(env.GAME_URL).origin === origin ? env.GAME_URL : `${origin}/`;
      return json(await accounts.startSignIn(env, url, auth[2], browser, returnTo, now));
    }
  }
  const connection = /^DELETE \/api\/me\/connections\/([a-z]+)$/.exec(endpoint);
  if (connection && isProvider(connection[1]!)) {
    const player = await store.authenticate(db, request);
    await accounts.disconnect(db, player, connection[1]);
    return json(await store.getProfile(db, player, now));
  }
  throw new HttpError(404, 'not_found', 'There is nothing at this address.');
}

export default {
  async fetch(request, env): Promise<Response> {
    const origin = request.headers.get('origin');
    if (request.method === 'OPTIONS') return withCors(preflight(), origin, env.ALLOWED_ORIGINS);

    const url = new URL(request.url);
    let response: Response;
    try {
      response = await route(request, env, url);
    } catch (error) {
      if (error instanceof HttpError) {
        response = errorResponse(error);
      } else {
        console.error(
          JSON.stringify({
            message: 'request failed',
            method: request.method,
            path: url.pathname,
            error: error instanceof Error ? (error.stack ?? error.message) : String(error),
          }),
        );
        response = errorResponse(new HttpError(500, 'server_error', 'Something went wrong on the server.'));
      }
    }
    // A WebSocket handshake has to be passed through untouched.
    return response.status === 101 ? response : withCors(response, origin, env.ALLOWED_ORIGINS);
  },

  async scheduled(_event, env): Promise<void> {
    const now = Date.now();
    const runs = await store.removeStaleRuns(env.DB, now);
    const signIns = await accounts.removeExpiredSignIns(env.DB, now);
    console.log(JSON.stringify({ message: 'nightly cleanup', runs, signIns }));
  },
} satisfies ExportedHandler<Env>;
