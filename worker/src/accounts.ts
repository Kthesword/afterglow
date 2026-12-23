import type { Provider, SignedIn, SignInResult } from '../../shared/api';
import { hash, randomKey } from './crypto';
import { HttpError } from './http';
import { suggestName } from './moderation';
import { identify, signInAddress, usesPkce } from './providers';
import { type Player, createPlayer, getProfile } from './store';

const LIFETIME = 10 * 60_000;
const KEY = /^[0-9a-f]{64}$/;

const callbackFor = (url: URL, provider: Provider) => `${url.origin}/api/auth/${provider}/callback`;

/**
 * Step 1. The browser sends a secret that it keeps to itself. Only the browser
 * that started a sign-in can finish it, so nobody can be signed in to someone
 * else's player by following a link.
 */
export async function startSignIn(
  env: Env, url: URL, provider: Provider, browser: unknown, returnTo: string, now: number,
): Promise<{ url: string }> {
  if (typeof browser !== 'string' || !KEY.test(browser)) throw new HttpError(400, 'bad_browser', 'Send a browser key.');
  const state = randomKey();
  const verifier = usesPkce(provider) ? randomKey() : null;
  const address = await signInAddress(env, provider, callbackFor(url, provider), state, verifier);
  if (!address) throw new HttpError(404, 'not_available', 'This service is not available yet.');
  await env.DB
    .prepare('INSERT INTO sign_ins (key_hash, provider, browser_hash, return_to, verifier, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await hash(state), provider, await hash(browser), returnTo, verifier, now + LIFETIME)
    .run();
  return { url: address };
}

/** Step 2. The service sends the player back here, and we send them on to the game with a one-time code. */
export async function finishAtService(env: Env, url: URL, provider: Provider, now: number): Promise<Response> {
  const state = url.searchParams.get('state') ?? '';
  const row = KEY.test(state) && (await env.DB
    .prepare(`DELETE FROM sign_ins WHERE key_hash = ? AND provider = ? AND subject IS NULL AND expires_at > ?
              RETURNING browser_hash, return_to, verifier`)
    .bind(await hash(state), provider, now)
    .first<{ browser_hash: string; return_to: string; verifier: string | null }>());
  const back = (result: string) => new Response(null, {
    status: 302,
    headers: { location: `${row ? row.return_to : env.GAME_URL}#signin=${result}`, 'cache-control': 'no-store' },
  });
  if (!row) return back('failed');

  const code = url.searchParams.get('code');
  if (!code) return back(url.searchParams.has('error') ? 'cancelled' : 'failed');
  try {
    const { subject, name } = await identify(env, provider, code, callbackFor(url, provider), row.verifier, now);
    const key = randomKey();
    await env.DB
      .prepare(`INSERT INTO sign_ins (key_hash, provider, browser_hash, return_to, subject, name, expires_at)
                VALUES (?, ?, ?, '', ?, ?, ?)`)
      .bind(await hash(key), provider, row.browser_hash, subject, suggestName(name), now + LIFETIME)
      .run();
    return back(key);
  } catch (error) {
    console.error(JSON.stringify({ message: 'sign-in failed', provider, error: String(error) }));
    return back('failed');
  }
}

/** Step 3. The game trades the one-time code for a player. `player` is whoever this browser plays as now. */
export async function completeSignIn(
  db: D1Database, player: Player | null, code: unknown, browser: unknown, now: number,
): Promise<SignedIn> {
  const row = typeof code === 'string' && typeof browser === 'string' && (await db
    .prepare(`DELETE FROM sign_ins WHERE key_hash = ? AND browser_hash = ? AND subject IS NOT NULL AND expires_at > ?
              RETURNING provider, subject, name`)
    .bind(await hash(code), await hash(browser), now)
    .first<{ provider: Provider; subject: string; name: string | null }>());
  if (!row) throw new HttpError(410, 'sign_in_expired', 'This sign-in has expired. Try again.');
  const { provider, subject } = row;

  const ownerOf = () => db
    .prepare(`SELECT players.id, players.name FROM identities JOIN players ON players.id = identities.player_id
              WHERE provider = ? AND subject = ?`)
    .bind(provider, subject)
    .first<Player>();
  const answer = async (who: Player, result: SignInResult, token: string | null): Promise<SignedIn> => ({
    token, provider, result, profile: await getProfile(db, who, now), suggestedName: row.name,
  });

  let owner = await ownerOf();
  if (!owner) {
    const fresh = player ? null : await createPlayer(db, now);
    const target = player ?? fresh!.player;
    // Both unique indexes are respected: one player per account, one account per service.
    await db
      .prepare('INSERT OR IGNORE INTO identities (provider, subject, player_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(provider, subject, target.id, now)
      .run();
    owner = await ownerOf();
    if (owner?.id === target.id) return answer(target, 'connected', fresh?.token ?? null);
    if (!owner) {
      throw new HttpError(409, 'service_taken', 'Your player already has another account from this service. Disconnect it first.');
    }
  }
  if (owner.id === player?.id) return answer(owner, 'connected', null);

  // The account belongs to another player: this browser switches to that one.
  if (player) {
    const connected = await db.prepare('SELECT 1 FROM identities WHERE player_id = ?').bind(player.id).first();
    if (connected) {
      throw new HttpError(409, 'other_player', 'This account belongs to another player. Sign out first, then use it to sign in.');
    }
    await merge(db, player, owner);
  }
  const token = randomKey();
  await db
    .prepare('INSERT INTO sessions (token_hash, player_id, created_at) VALUES (?, ?, ?)')
    .bind(await hash(token), owner.id, now)
    .run();
  return answer(owner, player ? 'merged' : 'signed-in', token);
}

/** Moves a guest's runs to a player. Where both played the same daily, the player's own attempt stands. */
async function merge(db: D1Database, guest: Player, into: Player): Promise<void> {
  await db.batch([
    db
      .prepare(`UPDATE players SET last_played = MAX(last_played, (SELECT last_played FROM players WHERE id = ?)) WHERE id = ?`)
      .bind(guest.id, into.id),
    db.prepare('UPDATE OR IGNORE runs SET player_id = ? WHERE player_id = ?').bind(into.id, guest.id),
    db.prepare('DELETE FROM runs WHERE player_id = ?').bind(guest.id),
    db.prepare('DELETE FROM sessions WHERE player_id = ?').bind(guest.id),
    // One person, so they count once.
    db.prepare('UPDATE totals SET players = players - 1 WHERE id = 1 AND EXISTS (SELECT 1 FROM players WHERE id = ?)').bind(guest.id),
    db.prepare('DELETE FROM players WHERE id = ?').bind(guest.id),
  ]);
}

export async function disconnect(db: D1Database, player: Player, provider: Provider): Promise<void> {
  await db.prepare('DELETE FROM identities WHERE player_id = ? AND provider = ?').bind(player.id, provider).run();
}

/** Forgets this browser's key. Refused for guests, who would have no way back to their player. */
export async function signOut(db: D1Database, player: Player, request: Request): Promise<void> {
  const connected = await db.prepare('SELECT 1 FROM identities WHERE player_id = ?').bind(player.id).first();
  if (!connected) throw new HttpError(409, 'not_connected', 'Connect an account before signing out.');
  const key = await hash(request.headers.get('authorization')!.slice('Bearer '.length));
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(key),
    db.prepare(`UPDATE players SET token_hash = 'signed-out:' || id WHERE token_hash = ?`).bind(key),
  ]);
}

export async function removeExpiredSignIns(db: D1Database, now: number): Promise<number> {
  return (await db.prepare('DELETE FROM sign_ins WHERE expires_at <= ?').bind(now).run()).meta.changes;
}
