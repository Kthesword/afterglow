/** Draws the app icons and the link preview image. Run with: npm run icons */
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const COLORS = ['#ffbe3d', '#8fdc5a', '#35d6c1', '#6f9bff', '#cb7bf5', '#ff6f61'];
const SHAPE = 'M0-66C20-66 29-74 39-91L66-136C85-170 50-196 0-196S-85-170-66-136L-39-91C-29-74-20-66 0-66Z';
const flower = COLORS.map((c, i) => `<path transform="rotate(${i * 60})" fill="${c}" d="${SHAPE}"/>`).join('') +
  '<circle r="50" fill="#fbf1e6"/>';
const icon = (radius: number, scale: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-256 -256 512 512"><rect x="-256" y="-256" width="512" height="512" rx="${radius}" fill="#17132a"/><g transform="scale(${scale})">${flower}</g></svg>`;

writeFileSync('public/icon.svg', icon(112, 1.12));

const browser = await chromium.launch();
const page = await browser.newPage();
async function shoot(path: string, svg: string, width: number, height = width) {
  await page.setViewportSize({ width, height });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${width}px;height:${height}px}</style>${svg}`);
  await page.screenshot({ path, omitBackground: true });
}
await shoot('public/icon-192.png', icon(112, 1.12), 192);
await shoot('public/icon-512.png', icon(112, 1.12), 512);
await shoot('public/icon-180.png', icon(0, 1.05), 180);
await shoot('public/icon-maskable.png', icon(0, 0.95), 512);
await shoot('public/social.png', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630">
  <defs><linearGradient id="s" x2="0" y2="1"><stop offset=".25" stop-color="#17132a"/><stop offset=".7" stop-color="#3c2346"/><stop offset="1" stop-color="#6b3345"/></linearGradient></defs>
  <rect width="1200" height="630" fill="url(#s)"/><g transform="translate(320 315) scale(1.3)">${flower}</g>
  <g fill="#fbf1e6" font-family="Segoe UI, system-ui, sans-serif"><text x="640" y="310" font-size="92" font-weight="700" letter-spacing="-3">Afterglow</text>
  <text x="644" y="372" font-size="34">Watch the glow, then play it back.</text></g></svg>`, 1200, 630);
await browser.close();
