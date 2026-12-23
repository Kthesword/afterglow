import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type NewPlayer, PROVIDERS, type Profile, type Provider, type SignedIn, type Stats } from '../../shared/api';
import worker from '../src/index';
import { removeExpiredSignIns } from '../src/accounts';
import { isRude } from '../src/moderation';

const GAME = 'https://kthesword.github.io';
const NOON = Date.parse('2027-03-10T12:00:00Z');
const BROWSER = 'b'.repeat(64);
const keys = Object.fromEntries(PROVIDERS.flatMap((p) => [
  [`${p.toUpperCase()}_CLIENT_ID`, `${p}-id`], [`${p.toUpperCase()}_CLIENT_SECRET`, `${p}-secret`],
]));
const ready = { ...env, ...keys } as Env;
let address = 0;

interface CallOptions { method?: string; token?: string | null; body?: unknown; origin?: string; on?: Env }
const call = (path: string, { method = 'GET', token, body, origin = GAME, on = ready }: CallOptions = {}) =>
  worker.fetch(new Request(path.startsWith('http') ? path : `https://api.test${path}`, {
    method,
    headers: { origin, 'cf-connecting-ip': `acc-${address++}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  }) as Parameters<typeof worker.fetch>[0], on);

const post = (path: string, body?: unknown, token?: string | null) => call(path, { method: 'POST', body, token });
const signUp = async () => (await post('/api/players')).json<NewPlayer>();
const me = async (token: string) => (await call('/api/me', { token })).json<Profile>();
const errorOf = async (response: Response) => (await response.json<{ error: string }>()).error;
const count = (table: string) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<number>('n');

const b64 = (data: string | ArrayBuffer) =>
  btoa(typeof data === 'string' ? unescape(encodeURIComponent(data)) : String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
let telegramKeys: CryptoKeyPair;
const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

/** Who the pretend services say is signing in, and everything they were asked. */
let person = { id: '42', name: 'Ana Lima' };
let telegramClaims: Record<string, unknown> = {};
let tamper = false;
let asked: Request[] = [];

async function services(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input as RequestInfo, init as RequestInit);
  asked.push(request.clone() as Request);
  const { host, pathname } = new URL(request.url);
  if (host === 'oauth.telegram.org' && pathname === '/token') {
    const head = b64(JSON.stringify({ alg: 'RS256', kid: 'k1' }));
    const body = b64(JSON.stringify({
      iss: 'https://oauth.telegram.org', aud: 'telegram-id', sub: person.id, name: person.name,
      exp: Date.now() / 1000 + 60, ...telegramClaims,
    }));
    const signature = await crypto.subtle.sign(RSA, telegramKeys.privateKey, new TextEncoder().encode(`${head}.${body}`));
    return Response.json({ id_token: `${head}.${tamper ? b64(JSON.stringify({ sub: 'someone-else' })) : body}.${b64(signature)}` });
  }
  if (pathname.endsWith('jwks.json')) {
    return Response.json({ keys: [{ ...(await crypto.subtle.exportKey('jwk', telegramKeys.publicKey) as JsonWebKey), kid: 'k1' }] });
  }
  if (request.method === 'POST') return Response.json({ access_token: 'access' });
  if (request.headers.get('authorization') !== 'Bearer access') return new Response('no', { status: 401 });
  if (host === 'api.x.com') return Response.json({ data: person });
  if (host === 'graph.facebook.com') return Response.json(person);
  return Response.json({ sub: person.id, name: person.name });
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as unknown as { TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1] }).TEST_MIGRATIONS);
  telegramKeys = await crypto.subtle.generateKey(
    { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']) as CryptoKeyPair;
});
beforeEach(async () => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  vi.spyOn(globalThis, 'fetch').mockImplementation(services as typeof fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  person = { id: '42', name: 'Ana Lima' };
  telegramClaims = {};
  tamper = false;
  asked = [];
  await env.DB.batch([...['runs', 'players', 'daily', 'identities', 'sessions', 'sign_ins'].map((t) => `DELETE FROM ${t}`),
    'UPDATE totals SET players = 0, games = 0'].map((sql) => env.DB.prepare(sql)));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const start = async (provider: Provider, browser = BROWSER) =>
  new URL((await (await post(`/api/auth/${provider}/start`, { browser })).json<{ url: string }>()).url);
/** The service sends the player back; returns what follows #signin=. */
async function returnFrom(provider: Provider, state: string, query = 'code=ok'): Promise<string> {
  const response = await call(`/api/auth/${provider}/callback?${query}&state=${state}`);
  expect(response.status).toBe(302);
  const location = response.headers.get('location')!;
  expect(location.startsWith(`${GAME}/afterglow/#signin=`)).toBe(true);
  return location.split('#signin=')[1]!;
}
const codeFor = async (provider: Provider, browser = BROWSER) =>
  returnFrom(provider, (await start(provider, browser)).searchParams.get('state')!);
const complete = (code: string, token?: string | null, browser = BROWSER) =>
  post('/api/auth/complete', { code, browser }, token);
const signIn = async (provider: Provider, token?: string | null) =>
  (await complete(await codeFor(provider), token)).json<SignedIn>();

describe('signing in', () => {
  it('offers only the services that have been set up', async () => {
    expect(await (await call('/api/auth')).json()).toEqual(PROVIDERS);
    expect(await (await call('/api/auth', { on: env })).json()).toEqual([]);
    const half = { ...env, GOOGLE_CLIENT_ID: 'x' } as Env;
    expect(await (await call('/api/auth', { on: half })).json()).toEqual([]);
    expect((await call('/api/auth/google/start', { method: 'POST', body: { browser: BROWSER }, on: env })).status).toBe(404);
    expect((await call('/api/auth/myspace/start', { method: 'POST', body: { browser: BROWSER } })).status).toBe(404);
  });

  it.each(PROVIDERS)('works from start to finish with %s', async (provider) => {
    const address = await start(provider);
    const callback = `https://api.test/api/auth/${provider}/callback`;
    expect(address.searchParams.get('client_id')).toBe(`${provider}-id`);
    expect(address.searchParams.get('redirect_uri')).toBe(callback);
    expect(address.search).not.toMatch(/\+|secret/);
    const code = await returnFrom(provider, address.searchParams.get('state')!);

    const exchange = asked[0]!;
    const form = new URLSearchParams(await exchange.text());
    expect(form.get('redirect_uri')).toBe(callback);
    const basic = exchange.headers.get('authorization');
    if (provider === 'x' || provider === 'telegram') expect(atob(basic!.slice(6))).toBe(`${provider}-id:${provider}-secret`);
    else expect(form.get('client_secret')).toBe(`${provider}-secret`);
    const challenge = address.searchParams.get('code_challenge');
    if (challenge) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(form.get('code_verifier')!));
      expect(b64(digest)).toBe(challenge);
    } else expect(['facebook', 'linkedin']).toContain(provider);

    const { token, profile } = await signUp();
    const result = await (await complete(code, token)).json<SignedIn>();
    // The account's name is offered, not applied.
    expect(result).toMatchObject({ provider, result: 'connected', token: null, suggestedName: 'Ana Lima' });
    expect(await me(token)).toEqual({ ...profile, connections: [provider] });
    expect(await env.DB.prepare('SELECT subject FROM identities').first('subject')).toBe('42');
    expect(await count('sign_ins')).toBe(0);
  });

  it('creates a player for someone new and recognises them on another device', async () => {
    const first = await signIn('google');
    expect(first).toMatchObject({ result: 'connected', token: expect.stringMatching(/^[0-9a-f]{64}$/) });
    await post('/api/me/name', { name: 'Ana' }, first.token);
    const second = await signIn('google');
    expect(second).toMatchObject({ result: 'signed-in', profile: { name: 'Ana' } });
    expect(second.token).not.toBe(first.token);
    for (const { token } of [first, second]) expect((await me(token!)).name).toBe('Ana');
    expect((await (await call('/api/stats')).json<Stats>()).players).toBe(1);
  });

  it("moves a guest's results to the player, keeping the player's own daily", async () => {
    const owner = await signUp();
    await signIn('google', owner.token);
    const guest = await signUp();
    const [{ id: ownerId }, { id: guestId }] = (await env.DB.prepare('SELECT id, name FROM players ORDER BY rowid').all<{ id: string }>()).results as [{ id: string }, { id: string }];
    const run = (id: string, player: string, mode: string, score: number) => env.DB
      .prepare(`INSERT INTO runs VALUES (?, ?, ?, '2027-03-10', 1, 0, 50, ?)`).bind(id, player, mode, score);
    await env.DB.batch([
      run('a', ownerId, 'daily', 3), run('b', ownerId, 'classic', 4), run('c', guestId, 'daily', 9), run('d', guestId, 'classic', 7),
    ]);
    const result = await signIn('google', guest.token);
    expect(result).toMatchObject({ result: 'merged', profile: { games: 3, best: 7, dailyScore: 3 } });
    expect((await call('/api/me', { token: guest.token })).status).toBe(401);
    expect((await me(owner.token)).games).toBe(3);
    expect(await count('runs')).toBe(3);
    expect((await (await call('/api/stats')).json<Stats>()).players).toBe(1);
  });

  it('never moves an account away from a player, or joins two connected players', async () => {
    const a = await signUp();
    await signIn('google', a.token);
    person = { id: '77', name: 'Bo' };
    const b = await signUp();
    await signIn('x', b.token);
    // Second Google account for the same player.
    expect(await errorOf(await complete(await codeFor('google'), a.token))).toBe('service_taken');
    // An account that belongs to someone else.
    expect(await errorOf(await complete(await codeFor('x'), a.token))).toBe('other_player');
    expect((await me(a.token)).connections).toEqual(['google']);
    expect((await me(b.token)).connections).toEqual(['x']);
    // Connecting the same account again changes nothing.
    expect(await signIn('x', b.token)).toMatchObject({ result: 'connected', token: null });
  });
});

describe('sign-in protection', () => {
  it('only finishes in the browser that started, once', async () => {
    const code = await codeFor('google');
    expect(await errorOf(await complete(code, null, 'c'.repeat(64)))).toBe('sign_in_expired');
    expect((await complete(code)).status).toBe(200);
    expect((await complete(code)).status).toBe(410);
  });

  it('refuses unknown, reused, mismatched and expired states', async () => {
    const state = (await start('google')).searchParams.get('state')!;
    expect(await returnFrom('google', 'f'.repeat(64))).toBe('failed');
    expect(await returnFrom('google', 'x')).toBe('failed');
    expect(await returnFrom('facebook', state)).toBe('failed');
    expect(await returnFrom('google', state)).toMatch(/^[0-9a-f]{64}$/);
    expect(await returnFrom('google', state)).toBe('failed');
    const late = (await start('google')).searchParams.get('state')!;
    vi.setSystemTime(NOON + 11 * 60_000);
    expect(await returnFrom('google', late)).toBe('failed');
    expect(await removeExpiredSignIns(env.DB, Date.now())).toBe(2);
  });

  it('does not accept a state as a finished code', async () => {
    const state = (await start('google')).searchParams.get('state')!;
    expect((await complete(state)).status).toBe(410);
  });

  it('expires finished codes', async () => {
    const code = await codeFor('google');
    vi.setSystemTime(NOON + 11 * 60_000);
    expect((await complete(code)).status).toBe(410);
  });

  it('reports cancelling and service failures', async () => {
    const state = (await start('google')).searchParams.get('state')!;
    expect(await returnFrom('google', state, 'error=access_denied')).toBe('cancelled');
    vi.mocked(fetch).mockResolvedValueOnce(new Response('no', { status: 400 }));
    expect(await codeFor('google')).toBe('failed');
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
    expect(await codeFor('google')).toBe('failed');
  });

  it('checks the signature, issuer, audience and age of Telegram tokens', async () => {
    tamper = true;
    expect(await codeFor('telegram')).toBe('failed');
    tamper = false;
    for (const claims of [{ iss: 'https://evil.example' }, { aud: 'other' }, { exp: 1 }, { exp: undefined }, { sub: undefined }]) {
      telegramClaims = claims;
      expect(await codeFor('telegram')).toBe('failed');
    }
  });

  it('starts only from the game, and returns only there', async () => {
    const from = (origin: string) => call('/api/auth/google/start', { method: 'POST', body: { browser: BROWSER }, origin });
    expect((await from('https://evil.example')).status).toBe(403);
    const { url } = await (await from('http://localhost:5173')).json<{ url: string }>();
    const back = await call(`/api/auth/google/callback?code=ok&state=${new URL(url).searchParams.get('state')}`);
    expect(back.headers.get('location')).toMatch(/^http:\/\/localhost:5173\/#signin=/);
    expect((await post('/api/auth/google/start', { browser: 'short' })).status).toBe(400);
  });
});

describe('managing a player', () => {
  it('signs out one browser and leaves the others', async () => {
    const guest = await signUp();
    expect(await errorOf(await post('/api/me/sign-out', undefined, guest.token))).toBe('not_connected');
    await signIn('google', guest.token);
    const other = await signIn('google');
    expect((await post('/api/me/sign-out', undefined, guest.token)).status).toBe(204);
    expect((await call('/api/me', { token: guest.token })).status).toBe(401);
    expect((await post('/api/me/sign-out', undefined, other.token)).status).toBe(204);
    expect((await call('/api/me', { token: other.token })).status).toBe(401);
    expect((await signIn('google')).result).toBe('signed-in');
  });

  it('disconnects a service and deletes everything on request', async () => {
    const { token } = await signUp();
    await signIn('google', token);
    await signIn('telegram', token);
    const profile = await (await call('/api/me/connections/google', { method: 'DELETE', token })).json<Profile>();
    expect(profile.connections).toEqual(['telegram']);
    const other = await signIn('telegram');
    await call('/api/me', { method: 'DELETE', token });
    expect((await call('/api/me', { token: other.token })).status).toBe(401);
    for (const table of ['players', 'identities', 'sessions']) expect(await count(table)).toBe(0);
  });

  it('takes typed names, tidied, and refuses unsuitable ones', async () => {
    const { token } = await signUp();
    const rename = (name: unknown) => post('/api/me/name', { name }, token);
    expect(await (await rename('  Zoë   O’Neil ')).json()).toMatchObject({ name: "Zoë O'Neil" });
    for (const bad of ['a', 'x'.repeat(21), 'www.site.com', 'me@mail.com', '<b>hi</b>', 'call 0501234567', 7, null, 'a\u202Eb']) {
      expect(await errorOf(await rename(bad))).toBe('bad_name');
    }
    expect(await errorOf(await rename('fuck you'))).toBe('rude_name');
    expect((await me(token)).name).toBe("Zoë O'Neil");
  });

  it('stops rude names without stopping real ones', () => {
    for (const name of ['Fuck', 'xXfuckerXx', 'F u c k', 'f-u-c-k you', 'FuuuCK', 'Sh1t', 'Shitty', 'b1tch 7', 'fück', 'Big Cock', 'фuсk'.replace('ф', 'f'), 'A55hole']) {
      expect(isRude(name), name).toBe(true);
    }
    for (const name of ['Scunthorpe', 'Matsushita', 'Yoshito', 'Hancock', 'Dick Van Dyke', 'Cassandra', 'Niger', 'Kanal', 'Analia', 'Essex',
      'Shiitake', 'J R R T', 'A B C', 'Pakistan', 'Grape', 'Titus', 'Cumberland', 'Amber Otter 42', 'Мария', 'محمد', 'Who Rex', 'Rapheal', 'Sexton', 'Chinkara']) {
      expect(isRude(name), name).toBe(false);
    }
  });

  it('only suggests names that would be accepted', async () => {
    person.name = 'Dr. Ana-Maria Lima dos Santos 🌸';
    expect((await signIn('google')).suggestedName).toBe('Dr Ana-Maria Lima');
    person = { id: '9', name: '🌸' };
    expect((await signIn('google')).suggestedName).toBeNull();
  });
});
