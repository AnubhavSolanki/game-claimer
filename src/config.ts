// All the knobs in one place — no magic paths or strings scattered through code.

/** Path to the real Chrome binary (puppeteer-core ships no browser). */
export const CHROME_PATH =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/**
 * A CLONE of the Default profile lives here. A separate data dir is required
 * because Chrome refuses the remote-debugging port on the real Default profile.
 * The logged-in session persists here across runs.
 */
export const USER_DATA_DIR =
  process.env.USER_DATA_DIR ||
  "/Users/I529208/Repositories/game-claimer/chrome-profile";

export const CHROME_PROFILE = "Default";
export const REMOTE_DEBUGGING_PORT = 9222;

/**
 * Run Chrome without a visible window. Set `HEADLESS=true` for unattended/
 * scheduled scan+claim runs *after* each source is already logged in. Login
 * itself needs a visible window (manual captcha/2FA), so leave this false for
 * first login. Default false.
 */
export const HEADLESS = process.env.HEADLESS === "true";

/**
 * A normal Chrome User-Agent. Headless Chrome's default UA contains
 * "HeadlessChrome", which Cloudflare blocks with a "Just a moment…" challenge.
 * Overriding it (plus a real window size) clears the challenge. Bump the version
 * to match the installed Chrome periodically.
 */
export const REAL_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";

/** How long to wait for a web component's shadow DOM to render. */
export const NAV_READY_TIMEOUT_MS = 20_000;
/** Poll interval while waiting for the user's one-time manual login. */
export const LOGIN_POLL_MS = 1_000;
/** Settle time after a page navigation for lazy grids/components. */
export const PAGE_SETTLE_MS = 2_500;

// --- Epic device-code OAuth -------------------------------------------------
// Login via Epic's official device-auth flow instead of the (captcha-guarded)
// browser login page. Values are public Epic constants.

export const EPIC_OAUTH_TOKEN_ENDPOINT =
  "https://account-public-service-prod.ol.epicgames.com/account/api/oauth/token";
export const EPIC_DEVICE_AUTH_ENDPOINT =
  "https://account-public-service-prod.ol.epicgames.com/account/api/oauth/deviceAuthorization";

/** Public (no-auth) endpoint listing the current weekly free games. */
export const FREE_GAMES_PROMOTIONS_ENDPOINT =
  "https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions";
/** Epic store GraphQL (used with the device-auth bearer for ownership checks). */
export const EPIC_GRAPHQL_ENDPOINT = "https://store.epicgames.com/graphql";

/** Fortnite launcher client credentials (public, baked into the game client). */
export const EPIC_DEVICE_CLIENT_ID =
  process.env.EPIC_DEVICE_CLIENT_ID || "98f7e42c2e3a4f86a74eb43fbb41ed39";
export const EPIC_DEVICE_CLIENT_SECRET =
  process.env.EPIC_DEVICE_CLIENT_SECRET || "0a2449a2-001a-451e-afec-3e812901c4d7";

/** Where device-auth tokens are stored between runs (gitignored). */
export const EPIC_AUTH_FILE =
  process.env.EPIC_AUTH_FILE ||
  "/Users/I529208/Repositories/game-claimer/epic-device-auth.json";

/** How long to wait for the user to approve the device-code URL. */
export const DEVICE_LOGIN_TIMEOUT_MS = 10 * 60_000;
