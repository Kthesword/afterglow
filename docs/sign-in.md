# Switching on sign-in

Each service needs an app registered under your own account there. The app gives you an ID and a secret. Once the server has both, the button for that service appears in the game. No code change is needed. Set up as many as you like, in any order.

To add a key without installing anything, open the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/workers/services/view/afterglow-api/production/settings), choose **Settings**, then **Variables and Secrets**, then **Add**. Choose the type **Secret**, use the exact names listed for each service below, and choose **Deploy**.

Or use the commands, which ask for the value and hide it while you type. Run `npx wrangler login` once first. Never put a secret in a file in this repository, an issue or a chat.

Every service asks for some of these:

| Asked for | Answer |
| --- | --- |
| Website | `https://kthesword.github.io/afterglow/` |
| Privacy policy | `https://kthesword.github.io/afterglow/privacy.html` |
| Data deletion instructions | `https://kthesword.github.io/afterglow/privacy.html#delete` |
| Icon | `public/icon-512.png` |

## Google

Free.

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview), create a project and choose **External** users.
2. Under **Clients**, create a client of type **Web application**.
3. Add this authorized redirect URI: `https://afterglow-api.kthesword.workers.dev/api/auth/google/callback`
4. Under **Audience**, publish the app. Until then only test users you list can sign in.

```sh
npx wrangler secret put GOOGLE_CLIENT_ID -c worker/wrangler.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET -c worker/wrangler.jsonc
```

## Telegram

Free.

1. In Telegram, open [@BotFather](https://t.me/botfather) and create a bot. Give it the game's name and icon, because players see them.
2. Open the BotFather mini app, choose the bot, then **Login Widget**.
3. Add this allowed URL: `https://afterglow-api.kthesword.workers.dev/api/auth/telegram/callback`
4. Keep the signing algorithm on RS256, the default.

```sh
npx wrangler secret put TELEGRAM_CLIENT_ID -c worker/wrangler.jsonc
npx wrangler secret put TELEGRAM_CLIENT_SECRET -c worker/wrangler.jsonc
```

## LinkedIn

Free. LinkedIn asks for a LinkedIn Page to attach the app to.

1. Create an app in the [developer portal](https://www.linkedin.com/developers/apps).
2. Under **Products**, add **Sign In with LinkedIn using OpenID Connect**.
3. Under **Auth**, add this redirect URL: `https://afterglow-api.kthesword.workers.dev/api/auth/linkedin/callback`

```sh
npx wrangler secret put LINKEDIN_CLIENT_ID -c worker/wrangler.jsonc
npx wrangler secret put LINKEDIN_CLIENT_SECRET -c worker/wrangler.jsonc
```

## Facebook

Free. Meta may ask you to verify yourself or a business before everyone can sign in.

1. Create an app in [Meta for Developers](https://developers.facebook.com/apps) and add **Facebook Login** for the web.
2. In its settings, add this valid OAuth redirect URI: `https://afterglow-api.kthesword.workers.dev/api/auth/facebook/callback`
3. Fill in the privacy policy and data deletion addresses, then switch the app to **Live**.

The ID is called **App ID** and the secret **App Secret**.

```sh
npx wrangler secret put FACEBOOK_CLIENT_ID -c worker/wrangler.jsonc
npx wrangler secret put FACEBOOK_CLIENT_SECRET -c worker/wrangler.jsonc
```

## X

**Costs money.** X charges for every sign-in: its [price list](https://docs.x.com/x-api/getting-started/pricing) had $0.010 per profile read in December 2026, paid from credit you buy in advance. Set a spending limit in the console.

1. Create an app in the [developer console](https://console.x.com).
2. In its authentication settings, choose **Web App** and read-only access.
3. Add this callback URL: `https://afterglow-api.kthesword.workers.dev/api/auth/x/callback`

Use the **OAuth 2.0** Client ID and Client Secret, not the API key.

```sh
npx wrangler secret put X_CLIENT_ID -c worker/wrangler.jsonc
npx wrangler secret put X_CLIENT_SECRET -c worker/wrangler.jsonc
```

## Checking and switching off

[This address](https://afterglow-api.kthesword.workers.dev/api/auth) lists the services that are on. To switch one off, delete one of its keys:

```sh
npx wrangler secret delete X_CLIENT_SECRET -c worker/wrangler.jsonc
```

If a sign-in fails, `npx wrangler tail afterglow-api` shows the reason while you try again. A redirect address that differs by even one character is the usual cause.

## Changing a rude name

Names are checked for common English slurs and swear words. Anything that slips through can be replaced by hand:

```sh
npx wrangler d1 execute afterglow --remote -c worker/wrangler.jsonc --command "UPDATE players SET name = 'New Player' WHERE name = 'the name'"
```
