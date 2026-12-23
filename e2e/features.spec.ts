import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { begin, clearRounds, miss, myTurn, petal, press } from './helpers';

test.skip(({ viewport }) => viewport!.width !== 1280, 'Behaviour is the same at every size');

test('can be played with only a keyboard', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press(' ');
  await myTurn(page);
  await page.keyboard.press(' ');
  await expect(page.locator('body')).toHaveAttribute('data-phase', 'play');
  await petal(page, 0).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('body')).not.toHaveAttribute('data-phase', 'play');
});

test('ignores taps while the pattern plays', async ({ page }) => {
  await page.goto('/');
  const run = await begin(page);
  await expect(page.locator('body')).toHaveAttribute('data-phase', 'watch');
  await press(page)((run.expected + 1) % 6);
  await myTurn(page);
});

test('relaxed gives one retry each round', async ({ page }) => {
  await page.goto('/');
  await page.locator('#modes label', { hasText: 'Relaxed' }).click();
  const run = await begin(page);
  await miss(page, run, press(page));
  await expect(page.locator('#headline')).toHaveText('Not quite');
  await expect(page.locator('#headline')).toHaveText('Round 1');
  await clearRounds(page, run, 1, press(page));
  await miss(page, run, press(page));
  await expect(page.locator('#headline')).toHaveText('Not quite');
  await expect(page.locator('#headline')).toHaveText('Round 2');
  await miss(page, run, press(page));
  await expect(page.locator('#headline')).toHaveText('New best: 1 round');
});

test('daily can be played once', async ({ page }) => {
  await page.goto('/');
  await page.locator('#modes label', { hasText: 'Daily' }).click();
  const run = await begin(page);
  await clearRounds(page, run, 2, press(page));
  await miss(page, run, press(page));
  await expect(page.locator('#detail')).toContainText('today');
  await expect(page.locator('#mode-note')).toContainText('Today: 2 rounds. Next pattern in');
  await page.reload();
  await expect(page.locator('#mode-note')).toContainText('Today: 2 rounds');
  await page.locator('#core').click();
  await expect(page.locator('#headline')).toHaveText('Daily is not available');
  await expect(page.locator('body')).toHaveAttribute('data-phase', 'home');
});

test('ending a run keeps the rounds cleared', async ({ page }) => {
  await page.goto('/');
  const run = await begin(page);
  await clearRounds(page, run, 2, press(page));
  await page.locator('#end').click();
  await expect(page.locator('#headline')).toHaveText('New best: 2 rounds');
  await expect(page.locator('#detail')).toContainText('of all time');
});

test('a run interrupted by closing the page is handed in on the next visit', async ({ page }) => {
  await page.goto('/');
  const run = await begin(page);
  await clearRounds(page, run, 2, press(page));
  const handedIn = page.waitForResponse((r) => r.url().endsWith('/finish'));
  await page.reload();
  expect((await (await handedIn).json()).score).toBe(2);
});

test('keeps a finished run while the server is unreachable', async ({ page }) => {
  await page.goto('/');
  const run = await begin(page);
  await clearRounds(page, run, 1, press(page));
  await page.route('**/finish', (route) => route.abort());
  await miss(page, run, press(page));
  await expect(page.locator('#detail')).toContainText('Saved on this device only.');
  await page.unroute('**/finish');
  const handedIn = page.waitForResponse((r) => r.url().endsWith('/finish'));
  await page.reload();
  expect((await (await handedIn).json()).score).toBe(1);
});

test('shows the pattern again after the page was hidden', async ({ page }) => {
  await page.goto('/');
  const setVisibility = (state: string) => page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  const run = await begin(page);
  await clearRounds(page, run, 2, press(page));
  await expect(page.locator('body')).toHaveAttribute('data-phase', 'watch');
  await expect(page.locator('.petal.on')).toHaveCount(1);
  await setVisibility('hidden');
  await page.waitForTimeout(2500);
  await expect(page.locator('body')).toHaveAttribute('data-phase', 'watch');
  await setVisibility('visible');
  await clearRounds(page, run, 1, press(page));
});

test('remembers settings', async ({ page }) => {
  await page.goto('/');
  await page.locator('#open-settings').click();
  await page.locator('#set-sound').click();
  await page.locator('#set-calm').click();
  await page.reload();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('html')).toHaveClass(/calm/);
});

const token = (page: Page) => page.evaluate(() => JSON.parse(localStorage.afterglow ?? '{}').token as string | null);

test('changes the name and deletes the player', async ({ page }) => {
  await page.goto('/');
  await page.locator('#open-player').click();
  const name = page.locator('#name');
  await expect(name).toHaveValue('');
  await expect(page.locator('#forget')).toBeHidden();

  // A name can be chosen before the first game.
  await name.fill('  Zoë   Lima 7 ');
  await name.press('Enter');
  await expect(page.locator('#player-status')).toHaveText('You now appear as Zoë Lima 7.');
  await expect(name).toHaveValue('Zoë Lima 7');

  await name.fill('www.site.com');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('#player-error')).toContainText('Use 2 to 20 letters');
  await expect(page.locator('#player-status')).toBeHidden();
  await name.fill('fuck you');
  await name.press('Enter');
  await expect(page.locator('#player-error')).toHaveText('Please choose a different name.');

  await page.reload();
  const run = await begin(page);
  await clearRounds(page, run, 1, press(page));
  await miss(page, run, press(page));
  await expect(page.locator('#share')).toBeVisible();
  await page.locator('#open-boards').click();
  await page.locator('#board-tabs label', { hasText: 'All time' }).click();
  await expect(page.locator('.board li.me')).toContainText('Zoë Lima 7 (you)');
  await page.keyboard.press('Escape');

  await page.locator('#open-player').click();
  await expect(name).toHaveValue('Zoë Lima 7');
  await page.locator('#random-name').click();
  await expect(name).toHaveValue(/^\w+ \w+ \d\d$/);
  await page.locator('#forget').click();
  await expect(page.locator('#forget')).toHaveText('Delete name and all results?');
  await page.locator('#forget').click();
  await expect(page.locator('#player-status')).toHaveText('Your player and all results are deleted.');
  await expect(name).toHaveValue('');
  expect(await token(page)).toBeNull();
});

const SERVICES = [
  ['google', 'accounts.google.com'], ['x', 'x.com'], ['facebook', 'www.facebook.com'],
  ['linkedin', 'www.linkedin.com'], ['telegram', 'oauth.telegram.org'],
] as const;

test('opens every service and copes with cancelling there', async ({ page }) => {
  for (const [provider, host] of SERVICES) {
    // Stands in for the service: the player presses Cancel.
    await page.route(`https://${host}/**`, (route) => {
      const asked = new URL(route.request().url()).searchParams;
      return route.fulfill({
        status: 302,
        headers: { location: `${asked.get('redirect_uri')}?error=access_denied&state=${asked.get('state')}` },
      });
    });
    await page.goto('/');
    await page.locator('#open-player').click();
    await page.locator(`[data-provider=${provider}]`).click();
    await expect(page.locator('#player-status')).toHaveText('Sign-in was cancelled. Nothing was changed.');
    expect(page.url()).toBe('http://localhost:4173/');
  }
});

test('connects an account, offers its name, and disconnects', async ({ page }) => {
  await page.goto('/');
  await page.locator('#open-player').click();
  await page.locator('#random-name').click();
  await expect(page.locator('#player-status')).toContainText('You now appear as');
  const own = await token(page);

  // The server's half is covered by worker/test; here its answers are played back.
  const profile = { name: 'Amber Otter 42', games: 3, best: 7, average: 5, streak: 0, dailyPlayed: false, dailyScore: null, rank: 1 };
  let connections = ['google'];
  await page.route('**/api/me', (route) => route.fulfill({ json: { ...profile, connections } }));
  await page.route('**/api/auth/google/start', (route) => route.fulfill({ json: { url: `http://localhost:4173/?back#signin=${'c'.repeat(64)}` } }));
  let sent: { code: string; browser: string } | null = null;
  await page.route('**/api/auth/complete', (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ json: { provider: 'google', result: 'connected', token: null, suggestedName: 'Ana Lima', profile: { ...profile, connections } } });
  });
  await page.locator('[data-provider=google]').click();
  await expect(page.locator('#player-status')).toContainText('Google is connected.');
  expect(sent!).toEqual({ code: 'c'.repeat(64), browser: expect.stringMatching(/^[0-9a-f]{64}$/) });
  expect(page.url()).toBe('http://localhost:4173/?back');
  expect(await token(page)).toBe(own);
  await expect(page.locator('#connections .connected')).toHaveText('GoogleDisconnect');

  // The account's name is used only when the player asks for it.
  await expect(page.locator('#name')).toHaveValue('Amber Otter 42');
  await page.route('**/api/me/name', (route) => {
    profile.name = route.request().postDataJSON().name;
    return route.fulfill({ json: { ...profile, connections } });
  });
  await page.locator('#suggestion').click();
  await expect(page.locator('#name')).toHaveValue('Ana Lima');
  await expect(page.locator('#suggestion')).toBeHidden();

  await page.route('**/api/me/connections/google', (route) => {
    connections = [];
    return route.fulfill({ json: { ...profile, connections } });
  });
  await page.getByRole('button', { name: 'Disconnect Google' }).click();
  await expect(page.locator('#player-status')).toHaveText('Google is disconnected.');
  await expect(page.locator('#sign-out')).toBeHidden();
});

test('switches to the player behind an account, and signs out', async ({ page }) => {
  await page.route('**/api/auth/complete', (route) => route.fulfill({ json: {
    provider: 'x', result: 'merged', token: 'd'.repeat(64), suggestedName: 'Ana',
    profile: { name: 'Ana', games: 3, best: 7, average: 5, streak: 0, dailyPlayed: false, dailyScore: null, rank: 1, connections: ['x'] },
  } }));
  await page.route('**/api/me', (route) => route.abort());
  await page.route('**/api/me/sign-out', (route) => route.fulfill({ status: 204 }));
  await page.goto(`/#signin=${'c'.repeat(64)}`);
  await expect(page.locator('#player-status')).toHaveText('Welcome back, Ana. The results from this browser were added to your player.');
  await expect(page.locator('#suggestion')).toBeHidden();
  expect(await token(page)).toBe('d'.repeat(64));
  await page.locator('#sign-out').click();
  await expect(page.locator('#player-status')).toHaveText('You are signed out on this device.');
  expect(await token(page)).toBeNull();
});

test('refuses a sign-in that was not started here', async ({ page }) => {
  await page.goto(`/#signin=${'c'.repeat(64)}`);
  await expect(page.locator('#player-error')).toHaveText('This sign-in has expired. Try again.');
  expect(page.url()).toBe('http://localhost:4173/');
});

const LINK = 'https://kthesword.github.io/afterglow/';

test('shares an image and a caption with the link to the game', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const run = await begin(page);
  await clearRounds(page, run, 2, press(page));
  await page.locator('#end').click();
  await page.locator('#share').click();

  const caption = page.locator('#share-text');
  await expect(caption).toHaveValue(`I cleared 2 rounds of Afterglow. Can you beat that? ${LINK}`);
  await expect(page.locator('#share-image')).toHaveJSProperty('naturalWidth', 1080);

  const download = page.waitForEvent('download');
  await page.locator('#share-save').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('afterglow-2.png');
  expect(readFileSync(await file.path()).subarray(1, 4).toString()).toBe('PNG');

  await page.locator('#share-copy-image').click();
  await expect(page.locator('#share-status')).toContainText('Image copied');
  expect(await page.evaluate(async () => (await navigator.clipboard.read())[0]!.types)).toContain('image/png');

  const own = `Beat this & win! ${LINK}`;
  await caption.fill(own);
  await page.locator('#share-copy').click();
  await expect(page.locator('#share-status')).toContainText('Caption copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(own);
  const target = async (id: string) => new URL((await page.locator(id).getAttribute('href'))!).searchParams;
  expect((await target('#share-whatsapp')).get('text')).toBe(own);
  expect((await target('#share-x')).get('text')).toBe(own);
  expect((await target('#share-facebook')).get('u')).toBe(LINK);
  expect((await target('#share-email')).get('body')).toBe(own);
});

test('explains what to do when the browser blocks the clipboard', async ({ page }) => {
  await page.addInitScript(() => {
    const blocked = () => Promise.reject(new DOMException('Blocked', 'NotAllowedError'));
    navigator.clipboard.writeText = blocked;
    navigator.clipboard.write = blocked;
    document.execCommand = () => false;
  });
  await page.goto('/');
  await begin(page);
  await myTurn(page);
  await page.locator('#end').click();
  await page.locator('#share').click();
  await page.locator('#share-copy-image').click();
  await expect(page.locator('#share-status')).toContainText('Use Save image');
  await page.locator('#share-copy').click();
  await expect(page.locator('#share-status')).toContainText('The caption is selected');
});

test('hands the image and caption to the share menu of the device', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { shared: unknown[]; fail: string };
    w.shared = [];
    navigator.canShare = () => true;
    navigator.share = async (data) => {
      if (w.fail) throw new DOMException('No', w.fail);
      const file = data!.files![0]!;
      w.shared.push({ text: data!.text, name: file.name, type: file.type, big: file.size > 10_000 });
    };
  });
  await page.goto('/');
  await begin(page);
  await myTurn(page);
  await page.locator('#end').click();
  await page.locator('#share').click();
  await page.locator('#share-text').fill(`My caption ${LINK}`);
  const send = page.locator('#share-native');
  await expect(send).toHaveText('Share image and caption');
  await send.click();
  expect(await page.evaluate(() => (window as unknown as { shared: unknown[] }).shared))
    .toEqual([{ text: `My caption ${LINK}`, name: 'afterglow-0.png', type: 'image/png', big: true }]);
  const fail = (name: string) => page.evaluate((value) => { (window as unknown as { fail: string }).fail = value; }, name);
  await fail('AbortError');
  await send.click();
  await expect(page.locator('#share-status')).toBeEmpty();
  await fail('NotAllowedError');
  await send.click();
  await expect(page.locator('#share-status')).toContainText('Sharing is blocked here');
});

test('recovers when the server no longer knows the player', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => { localStorage.afterglow = JSON.stringify({ token: '0'.repeat(64) }); });
  await page.reload();
  await page.locator('#core').click();
  await myTurn(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.afterglow).token)).toMatch(/^(?!0{64})[0-9a-f]{64}$/);
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });
  test('opens and plays without a connection', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#figures')).toBeHidden();
    await page.locator('#core').click();
    await myTurn(page);
    await page.locator('#end').click();
    await expect(page.locator('#detail')).toContainText('Saved on this device only.');
    await page.locator('#modes label', { hasText: 'Daily' }).click();
    await page.locator('#core').click();
    await expect(page.locator('#detail')).toContainText('needs a connection');
  });
});
