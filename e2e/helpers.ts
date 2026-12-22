import { type Page, expect } from '@playwright/test';
import type { StartedRun } from '../shared/api';
import { PAD_COUNT, Run } from '../shared/engine';

export const petal = (page: Page, pad: number) => page.locator(`[data-pad="${pad}"]`);

/** Starts a run and returns a copy of it that knows the pattern. */
export async function begin(page: Page): Promise<Run> {
  const response = page.waitForResponse((r) => r.url().endsWith('/api/runs') && r.request().method() === 'POST');
  await page.locator('#core').click();
  const { mode, seed } = (await (await response).json()) as StartedRun;
  return new Run(mode, seed);
}

export const myTurn = (page: Page) => expect(page.locator('body')).toHaveAttribute('data-phase', 'play', { timeout: 20_000 });

type Tap = (pad: number) => Promise<void>;
/** Taps the part of a petal furthest from the centre, as a finger would. */
export const touch = (page: Page): Tap => async (pad) => {
  const box = (await page.locator('#petals').boundingBox())!;
  const angle = (pad * Math.PI) / 3;
  const reach = box.width * (130 / 412);
  await page.touchscreen.tap(box.x + box.width / 2 + Math.sin(angle) * reach, box.y + box.height / 2 - Math.cos(angle) * reach);
};
export const click = (page: Page): Tap => async (pad) => {
  const box = (await page.locator('#petals').boundingBox())!;
  const angle = (pad * Math.PI) / 3;
  const reach = box.width * (130 / 412);
  await page.mouse.click(box.x + box.width / 2 + Math.sin(angle) * reach, box.y + box.height / 2 - Math.cos(angle) * reach);
};
export const press = (page: Page): Tap => (pad) => page.keyboard.press(String(pad + 1));

export async function clearRounds(page: Page, run: Run, count: number, tap: Tap): Promise<void> {
  for (let i = 0; i < count; i++) {
    await myTurn(page);
    const { round } = run;
    for (let step = 0; step < round; step++) {
      const pad = run.expected;
      run.tap(pad);
      await tap(pad);
    }
    await expect(page.locator('#core-main')).toHaveText(String(round + 1));
  }
}

export async function miss(page: Page, run: Run, tap: Tap): Promise<void> {
  await myTurn(page);
  const pad = (run.expected + 1) % PAD_COUNT;
  run.tap(pad);
  await tap(pad);
}

export async function noSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}
