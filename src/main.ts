import '@fontsource-variable/bricolage-grotesque/wght.css';
import './style.css';
import type { Board, FinishedRun, Leaderboard, Profile } from '../shared/api';
import type { Mode, Run } from '../shared/engine';
import { MAX_ROUNDS, isMode } from '../shared/engine';
import * as api from './api';
import { Sound } from './audio';
import { GAME_URL, drawCard } from './card';
import { Game, type Outcome, type Phase, type View } from './game';
import { PETALS, drawFlower } from './petals';
import { save, saved } from './storage';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const number = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const rounds = (n: number) => `${n} ${n === 1 ? 'round' : 'rounds'}`;

const sound = new Sound();
const petals = drawFlower($<SVGSVGElement>('petals'));
const ring = $<SVGCircleElement>('ring');
const core = $<HTMLButtonElement>('core');
const headline = $('headline');
const detail = $('detail');
const modes = $<HTMLFieldSetElement>('modes');
const glow = $('sky-glow');

let profile: Profile | null = null;
let outcome: Outcome | null = null;

const announce = (text: string) => { $('announce').textContent = text; };
const vibrate = (pattern: number | number[]) => {
  if (saved.vibration) navigator.vibrate?.(pattern);
};
function say(title: string, text: string): void {
  headline.textContent = title;
  detail.textContent = text;
}

// ---------- Petals ----------

const lightTimers = new Map<number, ReturnType<typeof setTimeout>>();

function lightPetal(pad: number, ms: number): void {
  const petal = petals[pad]!;
  const halo = $<SVGElement>(`glow-${pad}`);
  clearTimeout(lightTimers.get(pad));
  petal.classList.add('on');
  halo.classList.add('on');
  lightTimers.set(pad, setTimeout(() => {
    petal.classList.remove('on');
    halo.classList.remove('on');
  }, ms));
  // The sky keeps the colour for a moment after the petal goes dark.
  glow.style.setProperty('--glow', PETALS[pad]!.color);
  glow.classList.remove('fade');
  void glow.offsetWidth;
  glow.classList.add('fade');
}

petals.forEach((petal, pad) => {
  let pointerAt = -1000;
  petal.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pointerAt = event.timeStamp;
    // Keeps focus where it is, so Space does not repeat the last petal.
    event.preventDefault();
    game.tap(pad);
  });
  // Screen readers activate with a click and no pointer event before it.
  petal.addEventListener('click', (event) => {
    if (event.timeStamp - pointerAt > 700) game.tap(pad);
  });
  petal.addEventListener('keydown', (event) => {
    if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    event.stopPropagation();
    game.tap(pad);
  });
});

// ---------- Game view ----------

const CORE: Record<Phase, string> = { home: '', loading: '', watch: 'Watch', play: 'Your turn', over: 'Again' };

function showCore(phase: Phase, run: Run | null): void {
  const playing = phase === 'watch' || phase === 'play';
  const main = phase === 'home' ? 'Start' : phase === 'loading' ? '···' : String(playing ? run!.round : run!.score);
  $('core-main').textContent = main;
  $('core-sub').textContent = CORE[phase];
  core.setAttribute('aria-disabled', String(playing || phase === 'loading'));
  core.setAttribute('aria-label', playing ? `Round ${run!.round}. ${CORE[phase]}` :
    phase === 'over' ? `Score ${run!.score}. Again` : phase === 'loading' ? 'Getting ready' : 'Start');
}

const view: View = {
  phase(phase, run) {
    const before = document.body.dataset.phase;
    document.body.dataset.phase = phase;
    showCore(phase, run);
    const busy = phase !== 'home' && phase !== 'over';
    modes.disabled = busy;
    $('end').hidden = phase !== 'watch' && phase !== 'play';
    $('share').hidden = phase !== 'over';
    for (const petal of petals) petal.setAttribute('aria-disabled', String(phase !== 'play'));
    if (phase === 'loading') {
      petals.forEach((p) => p.classList.remove('missed'));
      ring.style.strokeDashoffset = '100';
      say('Get ready', 'Watch the pattern first.');
    }
    if (phase === 'watch') {
      say(`Round ${run!.round}`, run!.round === 1 ? 'Watch which petal lights up.' : 'Watch the whole pattern.');
      if (before !== 'watch') announce(`Round ${run!.round}. Watch.`);
    }
    if (phase === 'play') {
      const count = run!.round === 1 ? 'Tap that petal.' : `Tap the ${run!.round} petals in the same order.`;
      say('Your turn', run!.mode === 'relaxed' && run!.canRetry ? `${count} You have one retry.` : count);
      announce('Your turn');
    }
  },
  light(pad, ms) {
    lightPetal(pad, ms);
    sound.petal(pad, ms);
    if (game.phase === 'play') vibrate(12);
  },
  progress(done, total) {
    ring.style.strokeDashoffset = String(100 - (done / total) * 100);
  },
  cleared() {
    sound.cleared();
    pulse('cleared', 500);
  },
  retry() {
    sound.retry();
    vibrate([40, 60, 40]);
    pulse('wrong', 450);
    say('Not quite', 'Here is the pattern once more.');
    announce('Not quite. Watch the pattern once more.');
  },
  over(result) {
    outcome = result;
    if (result.missed !== null) {
      petals[result.missed]!.classList.add('missed');
      vibrate([70, 50, 120]);
      sound.over();
      pulse('wrong', 450);
    }
    if (result.isBest) sound.best();
    const title = result.perfect ? `All ${MAX_ROUNDS} rounds. Perfect!` :
      result.isBest ? `New best: ${rounds(result.score)}` : `You cleared ${rounds(result.score)}`;
    const text = [];
    if (result.missed !== null) text.push(`${PETALS[result.missed]!.name} was next.`);
    if (!result.isBest && result.mode !== 'daily') text.push(`Your best is ${result.best}.`);
    say(title, text.join(' '));
    announce(`${title}. ${text.join(' ')}`);
  },
  ranked(result) {
    showRank(result);
    if (result) void refresh();
  },
  refused(message) {
    say('Daily is not available', message);
    announce(message);
    void refresh();
  },
};
const game = new Game(view);

function showRank(result: FinishedRun | null): void {
  if (!outcome) return;
  let text = '';
  if (!result) text = 'Saved on this device only.';
  else if (outcome.mode === 'daily') text = result.rank ? `You are number ${number.format(result.rank)} today.` : 'Come back tomorrow for a new pattern.';
  else if (result.rank) text = `You are number ${number.format(result.rank)} of all time.`;
  if (text) detail.append(` ${text}`);
}

function pulse(name: string, ms: number): void {
  const flower = $('flower');
  flower.classList.add(name);
  setTimeout(() => flower.classList.remove(name), ms);
}

// ---------- Starting, ending, sharing ----------

function start(): void {
  sound.unlock();
  // The daily is spent: replay in Classic rather than showing an error.
  if (saved.mode === 'daily' && game.phase === 'over' && outcome?.mode === 'daily') setMode('classic');
  void game.start(saved.mode);
}
core.addEventListener('click', () => {
  if (core.getAttribute('aria-disabled') !== 'true') start();
});
$('end').addEventListener('click', () => {
  game.stop();
  core.focus();
});

const shareDialog = $<HTMLDialogElement>('share-dialog');
const caption = $<HTMLTextAreaElement>('share-text');
const picture = $<HTMLImageElement>('share-image');
const nativeShare = $<HTMLButtonElement>('share-native');
const saveLink = $<HTMLAnchorElement>('share-save');
const shareStatus = (text: string) => {
  $('share-status').textContent = text;
  if (text) $('share-status').scrollIntoView({ block: 'nearest' });
};
let card: File | null = null;

function resultText({ mode, score, perfect }: Outcome, day: Date): string {
  const where = mode === 'daily' ? `Afterglow's daily challenge for ${day.toISOString().slice(0, 10)}` : 'Afterglow';
  if (score === 0) return `I just played ${where}, a glowing memory game. How far can you get?`;
  return perfect ? `I cleared all ${score} rounds of ${where}. Perfect run!` : `I cleared ${rounds(score)} of ${where}. Can you beat that?`;
}

/** Keeps the links to other sites in step with the caption the player is editing. */
function linkCaption(): void {
  const text = encodeURIComponent(caption.value);
  $<HTMLAnchorElement>('share-whatsapp').href = `https://wa.me/?text=${text}`;
  $<HTMLAnchorElement>('share-x').href = `https://x.com/intent/post?text=${text}`;
  $<HTMLAnchorElement>('share-facebook').href = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(GAME_URL)}`;
  $<HTMLAnchorElement>('share-email').href = `mailto:?subject=${encodeURIComponent('Can you beat my Afterglow score?')}&body=${text}`;
}
caption.addEventListener('input', linkCaption);

$('share').addEventListener('click', async () => {
  if (!outcome || shareDialog.open) return;
  const finished = outcome;
  const day = new Date();
  try {
    card = new File([await drawCard({ ...finished, day })], `afterglow-${finished.score}.png`, { type: 'image/png' });
  } catch {
    card = null;
  }
  if (outcome !== finished || game.phase !== 'over' || shareDialog.open) return;
  if (picture.src) URL.revokeObjectURL(picture.src);
  picture.removeAttribute('src');
  $('share-picture').hidden = !card;
  $('share-files').hidden = !card;
  if (card) {
    picture.src = saveLink.href = URL.createObjectURL(card);
    picture.alt = `Afterglow result: ${rounds(finished.score)}`;
    saveLink.download = card.name;
  }
  const withPicture = !!card && !!navigator.canShare?.({ files: [card] });
  nativeShare.hidden = !navigator.share;
  nativeShare.textContent = withPicture ? 'Share image and caption' : 'Share caption';
  caption.value = `${resultText(finished, day)} ${GAME_URL}`;
  linkCaption();
  shareStatus('');
  shareDialog.showModal();
});

nativeShare.addEventListener('click', async () => {
  const files = card && navigator.canShare?.({ files: [card] }) ? { files: [card] } : {};
  try {
    await navigator.share({ ...files, text: caption.value });
  } catch (error) {
    if ((error as Error).name !== 'AbortError') shareStatus('Sharing is blocked here. Save the image and copy the caption instead.');
  }
});

$('share-copy-image').addEventListener('click', async () => {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': card! })]);
    shareStatus('Image copied. Paste it into your post.');
  } catch {
    shareStatus('This browser blocks copying images. Use Save image instead.');
  }
});

saveLink.addEventListener('click', () => shareStatus('Image saved to your downloads.'));

$('share-copy').addEventListener('click', async (event) => {
  let copied = false;
  try {
    await navigator.clipboard.writeText(caption.value);
    copied = true;
  } catch {
    // Some browsers block the clipboard API but still allow copying selected text.
    caption.focus();
    caption.select();
    copied = document.execCommand('copy');
  }
  if (copied) (event.target as HTMLElement).focus();
  shareStatus(copied ? 'Caption copied.' : 'This browser blocks copying. The caption is selected, so you can copy it yourself.');
});

addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
  const pad = '123456'.indexOf(event.key);
  if (pad >= 0) {
    game.tap(pad);
    return;
  }
  const onControl = (event.target as Element).closest('button, input, a');
  if (event.key === ' ' && !onControl && (game.phase === 'home' || game.phase === 'over')) {
    event.preventDefault();
    start();
  }
});

// ---------- Modes ----------

function untilTomorrow(): string {
  const minutes = Math.ceil((86_400_000 - (Date.now() % 86_400_000)) / 60_000);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

function showMode(): void {
  const notes: Record<Mode, string> = {
    classic: saved.best.classic ? `One mistake ends the run. Your best: ${saved.best.classic}` : 'One mistake ends the run.',
    relaxed: saved.best.relaxed ? `Slower, with a retry every round. Your best: ${saved.best.relaxed}` : 'Slower, with a retry every round.',
    daily: profile?.dailyPlayed
      ? `${profile.dailyScore === null ? 'Played today.' : `Today: ${rounds(profile.dailyScore)}.`} Next pattern in ${untilTomorrow()}.`
      : 'One pattern for everyone. One attempt a day.',
  };
  $('mode-note').textContent = notes[saved.mode];
}

function setMode(mode: Mode): void {
  saved.mode = mode;
  save();
  modes.querySelector<HTMLInputElement>(`[value=${mode}]`)!.checked = true;
  showMode();
}
modes.addEventListener('change', (event) => {
  const { value } = event.target as HTMLInputElement;
  if (isMode(value)) setMode(value);
});

// ---------- Numbers from the server ----------

async function refresh(): Promise<void> {
  const [stats, me] = await Promise.allSettled([api.getStats(), saved.token ? api.getProfile() : Promise.resolve(null)]);
  if (stats.status === 'fulfilled') {
    $('fig-players').textContent = compact.format(stats.value.players);
    $('fig-today').textContent = compact.format(stats.value.activeToday);
    $('fig-games').textContent = compact.format(stats.value.games);
  }
  $('figures').hidden = stats.status !== 'fulfilled';
  if (me.status === 'fulfilled') showProfile(me.value);
}

function showProfile(next: Profile | null): void {
  profile = next;
  if (next && next.best > saved.best.classic) {
    saved.best.classic = next.best;
    save();
  }
  $('player').hidden = !next;
  $('no-player').hidden = !!next;
  $('you').hidden = !next;
  if (next) {
    $('player-name').textContent = next.name;
    $('you-name').textContent = next.rank ? `${next.name}, number ${number.format(next.rank)} of all time` : next.name;
    $('you-best').textContent = number.format(next.best);
    $('you-average').textContent = number.format(next.average);
    $('you-games').textContent = number.format(next.games);
    $('you-streak').textContent = number.format(next.streak);
  }
  showMode();
}

api.watchOnline((online) => {
  $('live').hidden = online === null;
  if (online !== null) $('live-count').textContent = `${compact.format(online)} online`;
});

// ---------- Dialogs ----------

for (const [button, dialog] of [['open-boards', 'boards'], ['open-settings', 'settings']] as const) {
  const element = $<HTMLDialogElement>(dialog);
  $(button).addEventListener('click', () => {
    element.showModal();
    if (dialog === 'boards') void showBoard();
    else $('settings-error').textContent = '';
  });
}
for (const element of document.querySelectorAll('dialog')) {
  element.addEventListener('click', (event) => {
    if (event.target === element || (event.target as Element).closest('[data-close]')) element.close();
  });
}

const BOARD_NOTES: Record<Board, string> = {
  daily: "Today's challenge. A new pattern arrives at midnight UTC.",
  week: 'Best Classic runs from the last 7 days.',
  all: 'Best Classic runs ever.',
};
const boardList = $('board-list');

async function showBoard(): Promise<void> {
  const board = document.querySelector<HTMLInputElement>('[name=board]:checked')!.value as Board;
  $('board-note').textContent = BOARD_NOTES[board];
  boardList.setAttribute('aria-busy', 'true');
  let result: Leaderboard | null = null;
  try {
    result = await api.getLeaderboard(board);
  } catch {
    // Shown below.
  }
  if (board !== document.querySelector<HTMLInputElement>('[name=board]:checked')!.value) return;
  boardList.removeAttribute('aria-busy');
  if (!result || result.entries.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = result ? 'Nobody is on this board yet. Play a run to be first.' : 'The leaderboard could not be loaded. Check your connection and open it again.';
    boardList.replaceChildren(empty);
    return;
  }
  boardList.replaceChildren(...result.entries.map((entry, i, all) => {
    const row = document.createElement('li');
    row.classList.toggle('me', entry.you);
    row.classList.toggle('skip', i > 0 && entry.rank > all[i - 1]!.rank + 1);
    const cells = [String(entry.rank), entry.you ? `${entry.name} (you)` : entry.name, String(entry.score)];
    row.append(...cells.map((text) => {
      const cell = document.createElement('span');
      cell.textContent = text;
      return cell;
    }));
    return row;
  }));
}
$('board-tabs').addEventListener('change', () => void showBoard());

// ---------- Settings ----------

const deviceCalm = matchMedia('(prefers-reduced-motion: reduce)');

function applySettings(): void {
  sound.enabled = saved.sound;
  const calm = saved.calm ?? deviceCalm.matches;
  document.documentElement.classList.toggle('calm', calm);
  $('sound').setAttribute('aria-pressed', String(saved.sound));
  $<HTMLInputElement>('set-sound').checked = saved.sound;
  $<HTMLInputElement>('set-vibration').checked = saved.vibration;
  $<HTMLInputElement>('set-calm').checked = calm;
}
function change(update: () => void): void {
  update();
  save();
  applySettings();
}
$('sound').addEventListener('click', () => change(() => { saved.sound = !saved.sound; }));
$('set-sound').addEventListener('change', () => change(() => { saved.sound = !saved.sound; }));
$('set-vibration').addEventListener('change', () => change(() => { saved.vibration = !saved.vibration; }));
$('set-calm').addEventListener('change', (event) => change(() => {
  const wanted = (event.target as HTMLInputElement).checked;
  saved.calm = wanted === deviceCalm.matches ? null : wanted;
}));
deviceCalm.addEventListener('change', applySettings);
$('row-vibration').hidden = !('vibrate' in navigator) || !matchMedia('(pointer: coarse)').matches;

$('rename').addEventListener('click', async () => {
  try {
    showProfile(await api.rename());
  } catch {
    $('settings-error').textContent = 'The name could not be changed. Check your connection and try again.';
  }
});

const forget = $('forget');
let forgetTimer: ReturnType<typeof setTimeout> | undefined;
forget.addEventListener('click', async () => {
  clearTimeout(forgetTimer);
  if (forget.dataset.sure === undefined) {
    forget.dataset.sure = '';
    forget.textContent = 'Delete name and all results?';
    forgetTimer = setTimeout(resetForget, 5000);
    return;
  }
  resetForget();
  try {
    await api.forget();
    saved.best = { classic: 0, relaxed: 0 };
    save();
    showProfile(null);
  } catch {
    $('settings-error').textContent = 'Your player could not be deleted. Check your connection and try again.';
  }
});
function resetForget(): void {
  delete forget.dataset.sure;
  forget.textContent = 'Delete my player';
}

// ---------- Install and offline ----------

interface InstallPrompt extends Event { prompt(): Promise<void> }
let installPrompt: InstallPrompt | null = null;
const install = $('install');
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event as InstallPrompt;
  install.hidden = false;
});
addEventListener('appinstalled', () => { install.hidden = true; });
install.addEventListener('click', async () => {
  await installPrompt?.prompt();
  installPrompt = null;
  install.hidden = true;
});
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ---------- Go ----------

applySettings();
setMode(saved.mode);
void api.deliverPending().then(refresh);
addEventListener('online', () => void api.deliverPending().then(refresh));
setInterval(() => {
  if (document.visibilityState === 'visible' && !game.active) void refresh();
}, 60_000);
