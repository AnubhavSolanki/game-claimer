// Epic Games as a GameSource. All Epic-specific DOM lives here; the runner and
// the browser layer know nothing about it (SRP + OCP: a new source is a new file).
import type { BrowserSession } from "../browser.ts";
import type { ClaimResult, GameSource, Offer, OfferState } from "../model.ts";
import { NotSignedInError } from "../model.ts";
import { HEADLESS, NAV_READY_TIMEOUT_MS } from "../config.ts";
import { notifyDiscord } from "../notify.ts";
import { getValidAuth, startDeviceLogin, type DeviceAuth } from "./epic-auth.ts";
import { getWeeklyFreeGames, isOwned, resolveOffer, type FreeGame } from "./epic-api.ts";

const STORE_URL = "https://store.epicgames.com/";
const STORE_CART_URL = "https://store.epicgames.com/en-US/cart";
// Domains the EPIC_BEARER_TOKEN cookie is set on so Epic can exchange it for the
// real session cookie (EPIC_EG1) when we visit the store.
const BEARER_COOKIE_DOMAINS = [".epicgames.com"];
// How long to wait for Epic to mint EPIC_EG1 after the bearer is injected.
const EG1_WAIT_MS = 15_000;
// After clicking "Add to library": how often / how long to poll the API for ownership.
const CLAIM_POLL_MS = 2_000;
const CLAIM_CONFIRM_HEADLESS_MS = 30_000;
const CLAIM_CONFIRM_HEADFUL_MS = 180_000; // time for the user to solve a captcha

// Nav is rendered once its shadow root has any control. Logged out: <a> links;
// logged in: <button> account controls — so count both.
const NAV_RENDERED_SRC =
  "!!document.querySelector('egs-navigation')?.shadowRoot?.querySelectorAll('a,button').length";

// Pierces shadow roots for the "Sign in" <a href="/login...">. Present = logged
// out. Plain string (not a .toString()'d fn) so tsx/esbuild's __name helper
// doesn't leak into the page context.
const FIND_SIGN_IN_SRC = `(() => {
  const walk = (root) => {
    for (const a of root.querySelectorAll("a"))
      if ((a.getAttribute("href") || "").startsWith("/login")) return a;
    for (const el of root.querySelectorAll("*"))
      if (el.shadowRoot) { const hit = walk(el.shadowRoot); if (hit) return hit; }
    return null;
  };
  return walk(document);
})()`;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class EpicSource implements GameSource {
  readonly name = "Epic Games";
  private accessToken = "";

  async ensureLoggedIn(session: BrowserSession): Promise<void> {
    await session.goto(STORE_URL, { waitUntil: "domcontentloaded" });
    await session.waitForExpr(NAV_RENDERED_SRC, NAV_READY_TIMEOUT_MS);

    // Log in via Epic's device-code OAuth — no automated login page, so no
    // captcha/Cloudflare wall. A stored+refreshable token logs in silently;
    // otherwise the user approves a URL once in their own browser. We always get
    // a token (for the API), and inject it so the browser session is authed too.
    const auth = (await getValidAuth()) ?? (await this.deviceLogin());
    this.accessToken = auth.access_token;
    if (await this.injectBearer(session, auth)) {
      console.log(`${this.name}: signed in via device-auth token.`);
      return;
    }
    // Token was valid for the API but didn't authenticate the store session.
    throw new NotSignedInError(this.name);
  }

  // Run the device-code flow: print + Discord the verification URL, poll until
  // the user approves. Needs user action but no browser automation.
  private async deviceLogin(): Promise<DeviceAuth> {
    const { verificationUrl, poll } = await startDeviceLogin();
    const msg = `${this.name}: approve this login in any browser:\n>>> ${verificationUrl}`;
    console.log(`\n${msg}\n>>> Waiting for approval...\n`);
    await notifyDiscord(`🔑 **${this.name}**: approve login — ${verificationUrl}`);
    return poll();
  }

  // Inject the device-auth access token as EPIC_BEARER_TOKEN, then visit the cart
  // page — Epic exchanges the bearer for the real session cookie EPIC_EG1. We
  // wait for EPIC_EG1 (the logged-in signal), then confirm via the store nav.
  // Returns true once authenticated.
  private async injectBearer(session: BrowserSession, auth: DeviceAuth): Promise<boolean> {
    const expires = Math.floor(new Date(auth.expires_at).getTime() / 1000);
    await session.setCookies(
      BEARER_COOKIE_DOMAINS.map((domain) => ({
        name: "EPIC_BEARER_TOKEN",
        value: auth.access_token,
        domain,
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "Lax" as const,
        expires,
      })),
    );
    // Visiting the cart triggers Epic's bearer → EPIC_EG1 session exchange.
    // EPIC_EG1 is the authoritative logged-in signal (per the reference client).
    await session.goto(STORE_CART_URL, { waitUntil: "domcontentloaded" });
    const deadline = Date.now() + EG1_WAIT_MS;
    while (Date.now() < deadline) {
      if (await session.hasCookie(STORE_URL, "EPIC_EG1")) return true;
      await sleep(500);
    }
    return false; // Epic never minted EPIC_EG1 — bearer not accepted
  }

  async run(session: BrowserSession): Promise<ClaimResult[]> {
    // Discover + check ownership via Epic's API (authoritative). We do NOT scrape
    // product pages: those can render signed-out even when logged in, which made
    // owned games look claimable.
    const freeGames = await getWeeklyFreeGames();
    console.log(`${this.name}: found ${freeGames.length} free game(s) this week.`);

    const results: ClaimResult[] = [];
    for (const listed of freeGames) {
      const game = await resolveOffer(session, listed).catch(() => listed);
      const owned = await isOwned(session, game.offerId, game.namespace).catch(() => null);
      const state: OfferState = owned === null ? "unknown" : owned ? "owned" : "claimable";
      const offer: Offer = { title: game.title, locator: game.productSlug, state };
      results.push(await this.claim(session, offer, game));
    }
    return results;
  }

  // --- internals ----------------------------------------------------------

  // "Logged in" only counts on the store with the nav rendered and no /login
  // link. On /id/login there's no egs-navigation, so a bare "no sign-in link"
  // check would wrongly read as logged in — hence the nav guard.
  private async isLoggedIn(session: BrowserSession): Promise<boolean> {
    if (!session.url.startsWith(STORE_URL)) return false;
    try {
      if (!(await session.evaluateExpr<boolean>(NAV_RENDERED_SRC))) return false;
      return await session.evaluateExpr<boolean>(`!${FIND_SIGN_IN_SRC}`);
    } catch {
      return false; // context destroyed mid-navigation (expected during login)
    }
  }

  private async claim(session: BrowserSession, offer: Offer, game: FreeGame): Promise<ClaimResult> {
    if (offer.state === "owned") {
      console.log(`  ✓ ${offer.title} — already in library`);
      return { offer, outcome: "already-owned" };
    }
    if (offer.state === "unknown") {
      console.log(`  ? ${offer.title} — could not check ownership`);
      return { offer, outcome: "skipped", detail: "ownership check failed" };
    }
    // state === "claimable" — open the free checkout and add it to the library.
    console.log(`  ⚑ ${offer.title} — claimable, claiming...`);
    await session.goto(checkoutUrl(game), { waitUntil: "networkidle2" });
    try {
      await session.waitForExpr(ADD_TO_LIBRARY_PRESENT_SRC, NAV_READY_TIMEOUT_MS);
    } catch {
      console.log(`  ✗ ${offer.title} — checkout never showed "Add to library"`);
      return { offer, outcome: "failed", detail: `checkout didn't load — claim manually: ${userCheckoutLink(game)}` };
    }
    await session.evaluateExpr(CLICK_ADD_TO_LIBRARY_SRC);

    // Success = the API reports it owned. hCaptcha may interpose after the click:
    // headless can't solve it, so wait longer when a window is visible.
    const deadline = Date.now() + (HEADLESS ? CLAIM_CONFIRM_HEADLESS_MS : CLAIM_CONFIRM_HEADFUL_MS);
    while (Date.now() < deadline) {
      await sleep(CLAIM_POLL_MS);
      if (await isOwned(session, game.offerId, game.namespace).catch(() => false)) {
        console.log(`  🎁 ${offer.title} — claimed!`);
        return { offer: { ...offer, state: "owned" }, outcome: "claimed" };
      }
    }
    // Fallback (what claabs/vogler do): hand the user a one-click checkout link for
    // their real browser, which passes hCaptcha. Posted to Discord via ⚠️ Failed.
    console.log(`  ✗ ${offer.title} — not confirmed (captcha?)`);
    return { offer, outcome: "failed", detail: `captcha blocked it — claim in one click: ${userCheckoutLink(game)}` };
  }
}

// Free-game checkout URL for OUR authed browser. Epic renders #/free-checkout
// with an "Add to library" button.
const checkoutUrl = (game: FreeGame): string =>
  `https://store.epicgames.com/purchase?offers=1-${game.namespace}-${game.offerId}`;

// Checkout link for the USER's own browser. The bare checkout URL fails there with
// "account id missing" (no session on that page), so wrap it in Epic's login
// redirect, which signs in first and forwards with the account attached.
// Exact format from claabs/epicgames-freegames-node (purchase.ts).
const EPIC_WEB_CLIENT_ID = "875a3b57d3a640a6b7f9b4e883463ab4";
const userCheckoutLink = (game: FreeGame): string => {
  const checkout =
    `https://www.epicgames.com/store/purchase?highlightColor=0078f2` +
    `&offers=1-${game.namespace}-${game.offerId}&orderId&purchaseToken&showNavigation=true`;
  const login = new URL("https://www.epicgames.com/id/login");
  login.searchParams.set("noHostRedirect", "true");
  login.searchParams.set("redirectUrl", checkout);
  login.searchParams.set("client_id", EPIC_WEB_CLIENT_ID);
  return login.toString();
};

const ADD_TO_LIBRARY_PRESENT_SRC =
  `[...document.querySelectorAll("button")].some(b => /^add to library$/i.test((b.textContent||"").trim()))`;
const CLICK_ADD_TO_LIBRARY_SRC =
  `[...document.querySelectorAll("button")].find(b => /^add to library$/i.test((b.textContent||"").trim()))?.click()`;
