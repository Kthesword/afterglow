# Afterglow

A pattern-memory game for phone and computer. Watch the petals light up, then play them back. Each round adds one more.

**[Play Afterglow](https://kthesword.github.io/afterglow/)**

[![Test and publish](https://github.com/Kthesword/afterglow/actions/workflows/deploy.yml/badge.svg)](https://github.com/Kthesword/afterglow/actions/workflows/deploy.yml)

![Afterglow on a computer](docs/desktop.png)

<img src="docs/phone.png" alt="Afterglow on a phone, showing round 4 with one petal lit" width="280">

## The game

| Mode | How it works |
| --- | --- |
| **Classic** | One mistake ends the run. Counts for the 7-day and all-time leaderboards. |
| **Relaxed** | Slower, with one retry every round. |
| **Daily** | One pattern for everyone, one attempt a day, with a streak to keep. |

- Every petal has its own color, symbol and note, so color is never the only cue.
- Play by touch, mouse, or keyboard: `1` to `6` for the petals, `Space` to start.
- Install it from the browser menu. Classic and Relaxed work offline.
- Patterns stay under three flashes a second. "Less motion" follows the device setting.

## The server

| Feature | Details |
| --- | --- |
| Player count | Everyone who has started a game, and who played in the last 24 hours |
| Online now | Live count over WebSockets |
| Verified scores | The server picks the pattern, then replays your taps with the same rules as the game |
| Names and accounts | Players can type a name, and connect Google, X, Facebook, LinkedIn or Telegram to play as the same player on every device |
| Leaderboards | Today, 7 days and all time, one row per player |
| Daily challenge | A new pattern at midnight UTC, limited to one attempt by the database |
| Lost connections | Finished runs are kept on the device and handed in later, and never counted twice |
| Protection | Rate limits, request size limits, an origin allowlist and a content security policy |
| Upkeep | Structured logs, traces and a nightly cleanup of abandoned runs |

Score checks reject impossible or invented results. They cannot detect a bot that plays at human speed.

### Privacy

An account is optional. A player is a name and a random key kept in the browser; the server stores only a hash of the key, plus game results. Connecting an account adds the service's name and the ID it gives us. The server does not store emails, photos, access tokens, locations or IP addresses. Players can disconnect an account or delete everything in "Your player". See the [privacy page](https://kthesword.github.io/afterglow/privacy.html).

## How it fits together

```
shared/   Game rules, names and API types used by both sides
src/      The game: TypeScript, SVG and Web Audio, no framework
worker/   The server: Cloudflare Worker, D1 database, Durable Object
test/     Tests for the rules
e2e/      Browser tests at five screen sizes, with accessibility checks
```

GitHub Pages serves the game. Every push to `main` runs all tests and publishes the game if they pass. The server is deployed separately (see below).

### API

Requests marked with a key need `Authorization: Bearer <key>`.

| Request | Purpose |
| --- | --- |
| `GET /api/health` | Checks the server and database |
| `GET /api/stats` | Players, active today, games, best score, online now |
| `GET /api/live` | WebSocket with the online count |
| `GET /api/leaderboard?board=daily\|week\|all` | Top 20, plus your own row when a key is sent |
| `POST /api/players` | Creates a player and returns the key |
| `GET /api/me` (key) | Your record |
| `DELETE /api/me` (key) | Deletes you and your runs |
| `POST /api/me/name` (key) | Saves a name: `{"name": "Ana"}`. Without a body, picks a random one |
| `DELETE /api/me/connections/:service` (key) | Disconnects an account |
| `POST /api/me/sign-out` (key) | Forgets this browser's key |
| `GET /api/auth` | Services that are set up |
| `POST /api/auth/:service/start` | Starts a sign-in and returns the address to open |
| `GET /api/auth/:service/callback` | Where the service sends the player back |
| `POST /api/auth/complete` | Finishes a sign-in in the browser that started it |
| `POST /api/runs` (key) | Starts a run: `{"mode": "classic"}` |
| `POST /api/runs/:id/finish` (key) | Hands in the taps: `{"taps": "0314"}` |

## Development

You need Node 22 or newer.

```sh
npm install
npm run db:local   # create the local database
npm run dev:api    # server on http://localhost:8787
npm run dev        # game on http://localhost:5173, in a second terminal
```

| Command | What it does |
| --- | --- |
| `npm run check` | Type checks |
| `npm test` | Rule tests |
| `npm run test:api` | Server tests in the Workers runtime |
| `npm run test:e2e` | Browser tests (first run `npx playwright install chromium`) |

On Windows, use a short folder path. TypeScript and the local database fail when paths get too long.

### Deploying the server

```sh
npx wrangler login
npx wrangler d1 migrations apply afterglow --remote -c worker/wrangler.jsonc
npx wrangler deploy -c worker/wrangler.jsonc
```

To switch on sign-in, follow [docs/sign-in.md](docs/sign-in.md).

To run your own copy, create a database with `npx wrangler d1 create afterglow`, then change `database_id`, `GAME_URL` and `ALLOWED_ORIGINS` in `worker/wrangler.jsonc`, and the server address in `src/api.ts` and `vite.config.ts`.

## License

[MIT](LICENSE)
