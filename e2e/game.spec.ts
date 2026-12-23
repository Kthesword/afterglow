import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { begin, clearRounds, click, miss, myTurn, noSidewaysScroll, petal, press, touch } from './helpers';

test('plays a full game by touch or mouse and ranks it', async ({ page, hasTouch }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const shot = (name: string) => page.screenshot({ path: `test-results/shots/${info.project.name}-${name}.png` });

  await page.goto('/');
  await expect(page.locator('#live-count')).toHaveText(/\d+ online/);
  await expect(page.locator('#figures dd').first()).not.toBeEmpty();
  await noSidewaysScroll(page);
  await shot('home');

  const tap = hasTouch ? touch(page) : click(page);
  const run = await begin(page);
  await clearRounds(page, run, 3, tap);
  await expect(page.locator('.petal.on')).toHaveCount(1);
  await shot('watch');
  const missed = run.expected;
  await miss(page, run, tap);

  await expect(page.locator('#headline')).toHaveText('New best: 3 rounds');
  await expect(petal(page, missed)).toHaveClass(/missed/);
  await expect(page.locator('#detail')).toContainText('of all time');
  await noSidewaysScroll(page);
  await shot('over');

  await page.locator('#open-boards').click();
  await page.locator('#board-tabs label', { hasText: 'All time' }).click();
  await expect(page.locator('.board li.me')).toContainText('(you)');
  await expect(page.locator('#you-games')).toHaveText('1');
  await shot('boards');
  await page.keyboard.press('Escape');

  // One tap starts the next run.
  await begin(page);
  await myTurn(page);
  expect(errors).toEqual([]);
});

test('everything fits and is easy to hit', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#figures dd').first()).not.toBeEmpty();
  const height = page.viewportSize()!.height;
  const flower = (await page.locator('#flower').boundingBox())!;
  const modes = (await page.locator('#modes').boundingBox())!;
  expect(flower.y + flower.height).toBeLessThanOrEqual(height + 1);
  expect(modes.y + modes.height).toBeLessThanOrEqual(height + 1);
  const width = page.viewportSize()!.width;
  const panel = (await page.locator('.panel').boundingBox())!;
  if (width < 600) expect(Math.abs(panel.x - (width - panel.x - panel.width))).toBeLessThanOrEqual(1);
  for (const id of ['#core', '#modes']) {
    expect(await page.locator(id).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  }
  for (const button of await page.locator('button:visible, .modes label:visible').all()) {
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.5);
  }
  for (let pad = 0; pad < 6; pad++) {
    const box = (await petal(page, pad).locator('.rest').boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(60);
  }
});

test('passes automated accessibility checks on every screen', async ({ page }, info) => {
  const check = async () => {
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
  };
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('#figures dd').first()).not.toBeEmpty();
  await check();
  await page.locator('#open-settings').click();
  await check();
  await page.keyboard.press('Escape');
  await page.locator('#open-boards').click();
  await expect(page.locator('#board-list')).not.toHaveAttribute('aria-busy');
  await check();
  await page.keyboard.press('Escape');
  await page.locator('#open-player').click();
  await expect(page.locator('#connections li')).toHaveCount(5);
  // A full-length name has to be readable while typing.
  expect((await page.locator('#name').boundingBox())!.width).toBeGreaterThan(150);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-player.png` });
  await noSidewaysScroll(page);
  await check();
  await page.keyboard.press('Escape');
  const run = await begin(page);
  await myTurn(page);
  await check();
  await miss(page, run, press(page));
  await expect(page.locator('#share')).toBeVisible();
  await check();
  await page.locator('#share').click();
  await expect(page.locator('#share-dialog')).toBeVisible();
  await expect(page.locator('#share-image')).toHaveJSProperty('naturalWidth', 1080);
  await noSidewaysScroll(page);
  await check();
});
