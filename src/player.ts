import { PROVIDERS, type Profile, type Provider, type SignedIn } from '../shared/api';
import { cleanName } from '../shared/names';
import * as api from './api';
import { save, saved } from './storage';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

const LABELS: Record<Provider, string> = {
  google: 'Google', x: 'X', facebook: 'Facebook', linkedin: 'LinkedIn', telegram: 'Telegram',
};

const dialog = $<HTMLDialogElement>('player');
const form = $<HTMLFormElement>('name-form');
const input = $<HTMLInputElement>('name');
const status = $('player-status');
const error = $('player-error');
const suggestion = $('suggestion');
const list = $('connections');
const leave = $('sign-out');
const forget = $('forget');

let profile: Profile | null = null;
let available: Provider[] = [];
let onProfile: (profile: Profile | null) => void = () => {};

function tell(text: string): void {
  error.textContent = '';
  status.textContent = text;
}
function complain(problem: unknown, fallback: string): void {
  status.textContent = '';
  error.textContent = problem instanceof api.Refused && problem.status < 500 && problem.status !== 401 ? problem.message : fallback;
}

/** Runs one action at a time and shows what went wrong, if anything. */
let busy = false;
async function attempt(action: () => Promise<void>, fallback: string): Promise<void> {
  if (busy) return;
  busy = true;
  dialog.setAttribute('aria-busy', 'true');
  try {
    await action();
  } catch (problem) {
    complain(problem, fallback);
  } finally {
    busy = false;
    dialog.removeAttribute('aria-busy');
  }
}

/** Called with every fresh profile, whoever asked for it. */
export function showPlayer(next: Profile | null): void {
  // Leave the box alone while someone is typing in it.
  if (input.value === (profile?.name ?? '')) input.value = next?.name ?? '';
  profile = next;
  const connected = next?.connections ?? [];
  forget.hidden = !next;
  leave.hidden = connected.length === 0;
  const shown = PROVIDERS.filter((p) => available.includes(p) || connected.includes(p));
  $('accounts').hidden = shown.length === 0;
  $('accounts-note').textContent = connected.length > 0
    ? 'Sign in with a connected account on any device to play as this player.'
    : 'Connect an account to keep your name and results on every device, or to get back to a player you already connected.';
  // Rebuilding would drop keyboard focus, so only do it when something changed.
  const state = JSON.stringify([shown, connected]);
  if (list.dataset.state === state) return;
  list.dataset.state = state;
  list.replaceChildren(...shown.map((p) => connection(p, connected.includes(p))));
}

function connection(provider: Provider, connected: boolean): HTMLElement {
  const item = document.createElement('li');
  const icon = $<HTMLTemplateElement>(`icon-${provider}`).content.cloneNode(true);
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.provider = provider;
  button.className = 'text-button';
  if (connected) {
    item.className = 'connected';
    const name = document.createElement('span');
    name.append(icon, LABELS[provider]);
    button.textContent = 'Disconnect';
    button.setAttribute('aria-label', `Disconnect ${LABELS[provider]}`);
    button.addEventListener('click', () => void attempt(async () => {
      show(await api.disconnect(provider));
      tell(`${LABELS[provider]} is disconnected.`);
    }, 'The account could not be disconnected. Check your connection and try again.'));
    item.append(name, button);
  } else {
    button.append(icon, `Continue with ${LABELS[provider]}`);
    button.addEventListener('click', () => void attempt(async () => {
      tell(`Opening ${LABELS[provider]}…`);
      location.assign(await api.startSignIn(provider));
    }, `${LABELS[provider]} could not be opened. Check your connection and try again.`));
    item.append(button);
  }
  return item;
}

function show(next: Profile | null): void {
  onProfile(next);
}

// ---------- Name ----------

async function rename(name?: string): Promise<void> {
  const next = await api.rename(name);
  input.value = next.name;
  suggestion.hidden = true;
  show(next);
  tell(`You now appear as ${next.name}.`);
}
const NAME_FAILED = 'The name could not be saved. Check your connection and try again.';

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = cleanName(input.value);
  if (!name) {
    tell('');
    error.textContent = 'Use 2 to 20 letters, numbers, spaces, hyphens or apostrophes.';
    input.focus();
    return;
  }
  void attempt(() => rename(name), NAME_FAILED);
});
$('random-name').addEventListener('click', () => void attempt(() => rename(), NAME_FAILED));

// ---------- Signing out and deleting ----------

function reset(): void {
  saved.best = { classic: 0, relaxed: 0 };
  save();
  input.value = '';
  suggestion.hidden = true;
  show(null);
}

leave.addEventListener('click', () => void attempt(async () => {
  await api.signOut();
  reset();
  tell('You are signed out on this device.');
}, 'You could not be signed out. Check your connection and try again.'));

let forgetTimer: ReturnType<typeof setTimeout> | undefined;
function calmDown(): void {
  clearTimeout(forgetTimer);
  delete forget.dataset.sure;
  forget.textContent = 'Delete my player';
}
forget.addEventListener('click', () => {
  if (forget.dataset.sure === undefined) {
    forget.dataset.sure = '';
    forget.textContent = 'Delete name and all results?';
    forgetTimer = setTimeout(calmDown, 5000);
    return;
  }
  calmDown();
  void attempt(async () => {
    await api.forget();
    reset();
    tell('Your player and all results are deleted.');
  }, 'Your player could not be deleted. Check your connection and try again.');
});

// ---------- Coming back from a service ----------

function welcome({ provider, result, profile: next, suggestedName }: SignedIn): void {
  saved.best.classic = result === 'connected' ? Math.max(saved.best.classic, next.best) : next.best;
  save();
  show(next);
  input.value = next.name;
  if (result === 'connected') {
    tell(`${LABELS[provider]} is connected. You can now sign in to this player on any device.`);
    if (suggestedName && suggestedName !== next.name) {
      suggestion.textContent = `Use “${suggestedName}” as my name`;
      suggestion.hidden = false;
      suggestion.onclick = () => void attempt(() => rename(suggestedName), NAME_FAILED);
    }
  } else {
    tell(`Welcome back, ${next.name}.${result === 'merged' ? ' The results from this browser were added to your player.' : ''}`);
  }
}

/** Finishes a sign-in if the address says one just happened. */
export async function finishSignIn(): Promise<void> {
  const code = /^#signin=(\w+)$/.exec(location.hash)?.[1];
  if (!code) return;
  // The code works once and should not stay in the address or the history.
  history.replaceState(history.state, '', location.pathname + location.search);
  open();
  const failed = 'That sign-in did not work. Nothing was changed. Please try again.';
  if (code === 'cancelled') tell('Sign-in was cancelled. Nothing was changed.');
  else if (code === 'failed') error.textContent = failed;
  else {
    tell('Finishing sign-in…');
    await attempt(async () => welcome(await api.completeSignIn(code)), failed);
  }
}

function open(): void {
  tell('');
  suggestion.hidden = true;
  input.value = profile?.name ?? '';
  if (!dialog.open) dialog.showModal();
}

export function setUpPlayer(update: (profile: Profile | null) => void): void {
  onProfile = update;
  $('open-player').addEventListener('click', open);
  dialog.addEventListener('close', calmDown);
  // Coming back with the browser's Back button instead of finishing.
  addEventListener('pageshow', (event) => { if (event.persisted) tell(''); });
  const load = () => api.getProviders().then((providers) => {
    available = providers;
    showPlayer(profile);
  }).catch(() => {});
  void load();
  addEventListener('online', () => void load());
}
