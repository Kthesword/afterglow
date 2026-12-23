import { PROVIDERS, type Provider } from '../../shared/api';
import { challengeOf, fromBase64url } from './crypto';

/** Set with `wrangler secret put`. A service without both of its keys stays hidden. */
type Keys = { [K in `${Uppercase<Provider>}_CLIENT_${'ID' | 'SECRET'}`]?: string };
interface Credentials { id: string; secret: string }

/** Who the service says this is. The name is only ever offered, never used unasked. */
export interface Identity { subject: string; name: string }

interface Tokens { access_token?: string; id_token?: string }

interface Service {
  authorize: string;
  token: string;
  scope: string;
  /** The service supports PKCE, which ties the reply to the request that asked for it. */
  pkce: boolean;
  /** Sends the keys in a header instead of the form. */
  basicAuth?: boolean;
  identify(tokens: Tokens, credentials: Credentials, now: number): Promise<Identity>;
}

const TIMEOUT = 8000;

async function read(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${new URL(response.url || 'https://unknown').host} answered ${response.status}`);
  }
  return response.json();
}

/** Reads the profile the access token belongs to. */
const profileFrom = (url: string, pick: (data: any) => { id: unknown; name: unknown }) =>
  async ({ access_token }: Tokens): Promise<Identity> => {
    if (!access_token) throw new Error('no access token');
    const data = await read(await fetch(url, {
      headers: { authorization: `Bearer ${access_token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT),
    }));
    return identity(pick(data));
  };

function identity({ id, name }: { id: unknown; name: unknown }): Identity {
  if ((typeof id !== 'string' && typeof id !== 'number') || id === '') throw new Error('the profile has no id');
  return { subject: String(id), name: typeof name === 'string' ? name : '' };
}

const TELEGRAM = 'https://oauth.telegram.org';

/** Telegram has no profile address: everything is in a signed token, which has to be checked. */
async function identifyTelegram({ id_token }: Tokens, { id }: Credentials, now: number): Promise<Identity> {
  const [head, body, signature] = (id_token ?? '').split('.');
  if (!head || !body || !signature) throw new Error('no identity token');
  const decode = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64url(part))) as Record<string, unknown>;

  const { alg, kid } = decode(head);
  if (alg !== 'RS256') throw new Error('unexpected signature type');
  const { keys } = await read(await fetch(`${TELEGRAM}/.well-known/jwks.json`, { signal: AbortSignal.timeout(TIMEOUT) }));
  const jwk = (keys as (JsonWebKey & { kid?: string })[]).find((k) => k.kid === kid && k.kty === 'RSA');
  if (!jwk) throw new Error('unknown signing key');
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, algorithm, false, ['verify']);
  const signed = new TextEncoder().encode(`${head}.${body}`);
  if (!(await crypto.subtle.verify(algorithm, key, fromBase64url(signature), signed))) throw new Error('bad signature');

  const claims = decode(body);
  const audience = [claims.aud].flat().map(String);
  if (claims.iss !== TELEGRAM || !audience.includes(id) || !(Number(claims.exp) * 1000 > now)) {
    throw new Error('the identity token is not for this game');
  }
  return identity({ id: claims.sub, name: claims.name });
}

const SERVICES: Record<Provider, Service> = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'openid profile',
    pkce: true,
    identify: profileFrom('https://openidconnect.googleapis.com/v1/userinfo', (d) => ({ id: d.sub, name: d.name })),
  },
  x: {
    authorize: 'https://x.com/i/oauth2/authorize',
    token: 'https://api.x.com/2/oauth2/token',
    // X needs both to answer "who is this?".
    scope: 'users.read tweet.read',
    pkce: true,
    basicAuth: true,
    identify: profileFrom('https://api.x.com/2/users/me', (d) => ({ id: d.data?.id, name: d.data?.name })),
  },
  facebook: {
    authorize: 'https://www.facebook.com/v27.0/dialog/oauth',
    token: 'https://graph.facebook.com/v27.0/oauth/access_token',
    scope: 'public_profile',
    pkce: false,
    identify: profileFrom('https://graph.facebook.com/v27.0/me?fields=id,name', (d) => ({ id: d.id, name: d.name })),
  },
  linkedin: {
    authorize: 'https://www.linkedin.com/oauth/v2/authorization',
    token: 'https://www.linkedin.com/oauth/v2/accessToken',
    scope: 'openid profile',
    pkce: false,
    identify: profileFrom('https://api.linkedin.com/v2/userinfo', (d) => ({ id: d.sub, name: d.name })),
  },
  telegram: {
    authorize: `${TELEGRAM}/auth`,
    token: `${TELEGRAM}/token`,
    scope: 'openid profile',
    pkce: true,
    basicAuth: true,
    identify: identifyTelegram,
  },
};

export const isProvider = (value: string): value is Provider => (PROVIDERS as readonly string[]).includes(value);

function credentialsFor(env: Env, provider: Provider): Credentials | null {
  const keys: Env & Keys = env;
  const prefix = provider.toUpperCase() as Uppercase<Provider>;
  const id = keys[`${prefix}_CLIENT_ID`]?.trim();
  const secret = keys[`${prefix}_CLIENT_SECRET`]?.trim();
  return id && secret ? { id, secret } : null;
}

export const availableProviders = (env: Env) => PROVIDERS.filter((provider) => credentialsFor(env, provider));

export const usesPkce = (provider: Provider) => SERVICES[provider].pkce;

/** Where to send the player to sign in, or null if this service is not set up. */
export async function signInAddress(
  env: Env, provider: Provider, callback: string, state: string, verifier: string | null,
): Promise<string | null> {
  const credentials = credentialsFor(env, provider);
  if (!credentials) return null;
  const { authorize, scope } = SERVICES[provider];
  const url = new URL(authorize);
  const query: Record<string, string> = {
    response_type: 'code', client_id: credentials.id, redirect_uri: callback, scope, state,
  };
  if (verifier) Object.assign(query, { code_challenge: await challengeOf(verifier), code_challenge_method: 'S256' });
  // %20 rather than +, which not every service reads as a space.
  url.search = Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return url.href;
}

/** Trades the code from the service for the identity behind it. */
export async function identify(
  env: Env, provider: Provider, code: string, callback: string, verifier: string | null, now: number,
): Promise<Identity> {
  const credentials = credentialsFor(env, provider);
  if (!credentials) throw new Error('not set up');
  const service = SERVICES[provider];
  const form = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: callback, client_id: credentials.id,
  });
  if (verifier) form.set('code_verifier', verifier);
  const headers: Record<string, string> = { accept: 'application/json' };
  if (service.basicAuth) headers.authorization = `Basic ${btoa(`${credentials.id}:${credentials.secret}`)}`;
  else form.set('client_secret', credentials.secret);
  const response = await fetch(service.token, {
    method: 'POST', headers, body: form, signal: AbortSignal.timeout(TIMEOUT),
  });
  return service.identify((await read(response)) as Tokens, credentials, now);
}
