import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { type Plugin, defineConfig } from 'vite';

const API = process.env.VITE_API_URL ?? 'https://afterglow-api.kthesword.workers.dev';

/** Limits the published page to its own files and the game server. */
function contentSecurityPolicy(): Plugin {
  const policy = [
    "default-src 'self'", "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline'", "object-src 'none'", "base-uri 'none'",
    `connect-src 'self' ${API} ${API.replace(/^http/, 'ws')}`,
  ].join('; ');
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
    ],
  };
}

/** Writes sw.js with the exact list of built files, so the game opens offline. */
function offline(): Plugin {
  return {
    name: 'offline',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const built = Object.keys(bundle).filter((f) => !f.endsWith('.map') && f !== 'index.html');
        const extra = readdirSync('public').filter((f) => f !== 'social.png');
        const hash = createHash('sha256').update(Object.keys(bundle).join());
        const page = bundle['index.html'];
        if (page?.type === 'asset') hash.update(page.source);
        for (const file of extra) hash.update(readFileSync(`public/${file}`));
        const source = readFileSync('src/sw.js', 'utf8')
          .replace('__VERSION__', hash.digest('hex').slice(0, 12))
          .replace("['__FILES__']", JSON.stringify(['./', ...built, ...extra]));
        this.emitFile({ type: 'asset', fileName: 'sw.js', source });
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [contentSecurityPolicy(), offline()],
  build: { target: 'es2022', modulePreload: { polyfill: false } },
});
