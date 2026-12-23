import { expect, test } from '@playwright/test';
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

test('remembers settings, renames and deletes the player', async ({ page }) => {
  await page.goto('/');
  const run = await begin(page);
  await miss(page, run, press(page));
  await expect(page.locator('#share')).toBeVisible();
  await page.locator('#open-settings').click();
  const name = page.locator('#player-name');
  await expect(name).toHaveText(/^\w+ \w+ \d\d$/);
  const before = await name.textContent();
  await page.locator('#rename').click();
  await expect(name).not.toHaveText(before!);
  await page.locator('#set-sound').click();
  await page.locator('#set-calm').click();
  await page.locator('#forget').click();
  await expect(name).toBeVisible();
  await page.locator('#forget').click();
  await expect(page.locator('#no-player')).toBeVisible();
  await page.reload();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('html')).toHaveClass(/calm/);
  expect(await page.evaluate(() => JSON.parse(localStorage.afterglow).token)).toBeNull();
});

test('shares a result with the link to the game', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const run = await begin(page);
  await clearRounds(page, run, 2, press(page));
  await page.locator('#end').click();
  await page.locator('#share').click();
  const message = 'I cleared 2 rounds of Afterglow. Can you beat that? https://kthesword.github.io/afterglow/';
  await expect(page.locator('#share-text')).toHaveValue(message);
  await page.locator('#share-copy').click();
  await expect(page.locator('#share-status')).toContainText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(message);
  const target = async (id: string) => new URL((await page.locator(id).getAttribute('href'))!);
  expect((await target('#share-whatsapp')).searchParams.get('text')).toBe(message);
  expect((await target('#share-x')).searchParams.get('url')).toBe('https://kthesword.github.io/afterglow/');
  expect((await target('#share-facebook')).searchParams.get('u')).toBe('https://kthesword.github.io/afterglow/');
  expect((await target('#share-email')).searchParams.get('body')).toBe(message);
});

test('can still share when the browser blocks the clipboard', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('Blocked', 'NotAllowedError'));
    document.execCommand = () => false;
  });
  await page.goto('/');
  await begin(page);
  await myTurn(page);
  await page.locator('#end').click();
  await page.locator('#share').click();
  await page.locator('#share-copy').click();
  await expect(page.locator('#share-status')).toContainText('The message is selected');
  expect(await page.evaluate(() => getSelection()!.toString())).toContain('https://kthesword.github.io/afterglow/');
});

test('uses the share menu of a phone, and the share window if that fails', async ({ page }) => {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) => query === '(pointer: coarse)' ? { matches: true } as MediaQueryList : real(query);
    const w = window as unknown as { shared: ShareData[]; broken: boolean };
    w.shared = [];
    navigator.share = async (data) => {
      if (w.broken) throw new DOMException('Blocked', 'NotAllowedError');
      w.shared.push(data!);
    };
  });
  await page.goto('/');
  await begin(page);
  await myTurn(page);
  await page.locator('#end').click();
  await page.locator('#share').click();
  expect(await page.evaluate(() => (window as unknown as { shared: ShareData[] }).shared[0]!.url)).toBe('https://kthesword.github.io/afterglow/');
  await expect(page.locator('#share-dialog')).toBeHidden();
  await page.evaluate(() => { (window as unknown as { broken: boolean }).broken = true; });
  await page.locator('#share').click();
  await expect(page.locator('#share-dialog')).toBeVisible();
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
