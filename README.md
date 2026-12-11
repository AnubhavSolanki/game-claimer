# game-claimer

> Automatically claims free games from Epic Games Store by driving real Chrome with a persisted login.

## Prerequisites

- Node.js >= 18 (uses built-in `fetch`)
- Google Chrome installed at `/Applications/Google Chrome.app` (macOS) — this drives your real Chrome, not a bundled Chromium
- An Epic Games account

## Quick Start

```bash
cd game-claimer
npm install

# Configure the Discord webhook (optional — for claim/failure notifications)
echo 'DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...' >> .env

# Run
npm run claim
```

On the **first run** (or after the saved session expires), Chrome opens on Epic's login page and the script waits while you sign in **by hand** in that window — use any method. The session is then saved to `./chrome-profile` and reused on every later run with no manual step.

### Available Commands

| Command | Description |
|---------|-------------|
| `npm run claim` | Launch Chrome, log in (or reuse session), scan free games, claim unowned ones |
| `npm run typecheck` | Type-check the project with `tsc` |

## How It Works

1. Launches real Chrome (via `puppeteer-core` + stealth plugin) with a dedicated profile dir `./chrome-profile` on remote-debugging port 9222.
2. Checks whether the Epic session is still valid (reads the `egs-navigation` web component's shadow DOM). If not, opens the login page and waits for you to sign in manually.
3. Opens the free-games page, finds the weekly "Free Now" giveaway(s), opens each product page, and reads the purchase button to tell owned from claimable.
4. Posts a Discord message when a game is claimed or a claim fails (if `DISCORD_WEBHOOK_URL` is set). Silent on runs where everything is already owned.

### Architecture

Structured so new sources (Prime Gaming, GOG, …) can be added without touching the runner:

| File | Responsibility |
|------|----------------|
| `src/model.ts` | Domain types + the `GameSource` interface every source implements |
| `src/config.ts` | Paths, URLs, timeouts |
| `src/browser.ts` | Chrome launch + the `BrowserSession` abstraction sources depend on |
| `src/sources/epic.ts` | `EpicSource` — all Epic-specific DOM and logic |
| `src/notify.ts` | Discord webhook posting |
| `src/index.ts` | Composition root — add a source to the `SOURCES` array |

To add a source: create `src/sources/<name>.ts` implementing `GameSource`, then add it to `SOURCES` in `src/index.ts`. Nothing else changes.

## Why Login Is Manual

Epic/Google defend the login step against automation, so every automated login path fails:

- **Google OAuth** → hard-blocked in the automated browser ("This browser or app may not be secure").
- **Epic email/password** → hCaptcha + "verify with emailed code" on a new/automated browser.
- **Copying cookies from normal Chrome** → Epic binds sessions to the browser fingerprint that created them and rejects moved sessions; Chrome also app-bound-encrypts cookies (`v11`), so a raw cookie-file copy is wiped on launch.

The one approach that works: log in **inside the automated browser itself**, once. The session is then valid there and persists in `./chrome-profile` for weeks. The script only re-prompts when it expires.

## Known Issues

- **The purchase step is not implemented.** The script detects claimable games but does not yet click Get → Place Order (see `TODO(purchase)` in `src/sources/epic.ts`). Epic's purchase-modal selectors could not be verified because every currently-free game was already owned during development. When a game you don't own is free, run the claimer, read the live "Get"-state DOM, and wire the clicks. The modal's "Place Order" lives inside an iframe.
- **macOS + Chrome path is hardcoded** in `src/config.ts` (`CHROME_PATH`, `USER_DATA_DIR`). Adjust for another OS or install location.

## Troubleshooting

### "not signed in" every run
**Symptom**: The script opens the login page on every run even after you've logged in.
**Fix**: The saved session expired or was never completed. Finish the manual login in the Chrome window; it's saved to `./chrome-profile` afterward. Don't delete that directory.

### Chrome won't start / port 9222 in use
**Symptom**: Launch fails or hangs.
**Fix**: A previous run's Chrome may still be alive. Quit any Chrome started from `./chrome-profile`, then re-run.

## Further Docs

See [`docs/`](docs/README.md) for the architecture, the full login/anti-automation story, selector details, and gotchas.
