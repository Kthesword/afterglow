import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const API = 'http://localhost:8787';

// Every test comes from one address, so the test server gets roomier rate limits.
// The real limits are covered by worker/test.
const config = 'worker/wrangler.e2e.jsonc';
// Test workers load this file too; rewriting it there would restart the server mid-test.
if (process.env.TEST_WORKER_INDEX === undefined) {
  writeFileSync(config, readFileSync('worker/wrangler.jsonc', 'utf8').replace(/"limit": \d+/g, '"limit": 100000'));
}
const data = path.join(tmpdir(), 'afterglow-e2e');
// Pretend keys, so every sign-in button is shown. No test talks to the real services.
const keys = ['GOOGLE', 'X', 'FACEBOOK', 'LINKEDIN', 'TELEGRAM']
  .flatMap((name) => [`--var ${name}_CLIENT_ID:test`, `--var ${name}_CLIENT_SECRET:test`]).join(' ');
const wrangler = (args: string) => `npx wrangler ${args} -c ${config} --persist-to "${data}"`;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: process.env.CI ? 1 : 2,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173', serviceWorkers: 'block', trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'small-phone', use: { ...devices['Pixel 7'], viewport: { width: 320, height: 568 } } },
    { name: 'phone-landscape', use: { ...devices['Pixel 7 landscape'] } },
    { name: 'tablet', use: { ...devices['Pixel 7'], viewport: { width: 820, height: 1180 } } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: `${wrangler('d1 migrations apply afterglow --local')} && ${wrangler(`dev --port 8787 ${keys}`)}`,
      url: `${API}/api/health`,
      env: { CI: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run build && npm run preview',
      url: 'http://localhost:4173',
      env: { VITE_API_URL: API },
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
