// Amazon Luna as a GameSource. Luna and Prime Gaming share one Amazon/Prime
// login, so signing in here also covers a future Prime Gaming source. All
// Luna-specific DOM lives here (SRP); a new source is a new file (OCP).
import type { BrowserSession } from "../browser.ts";
import type { ClaimResult, DiscoveredOffer, GameSource, Offer, OfferState } from "../model.ts";
import { NotSignedInError } from "../model.ts";
import { HEADLESS, LOGIN_POLL_MS, NAV_READY_TIMEOUT_MS, PAGE_SETTLE_MS } from "../config.ts";

const CLAIMS_URL = "https://luna.amazon.com/claims/home";

// Logged out, Luna's header shows a "Sign in" control; logged in it's gone and
// the claims grid renders. So: claims cards present AND no "Sign in" => logged in.
// String exprs (not functions) to avoid tsx/esbuild's __name leak in the page.
const SIGN_IN_PRESENT_SRC =
  `[...document.querySelectorAll("a,button")]` +
  `.some(e => /^Sign in$/i.test((e.textContent||"").trim()))`;
const CARDS_PRESENT_SRC =
  `document.querySelectorAll('a[href*="/claims/"][href*="/dp/"]').length > 0`;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class LunaSource implements GameSource {
  readonly name = "Amazon Luna";

  async ensureLoggedIn(session: BrowserSession): Promise<void> {
    await session.goto(CLAIMS_URL, { waitUntil: "networkidle2" });
    await sleep(PAGE_SETTLE_MS);

    if (await this.isLoggedIn(session)) {
      console.log(`${this.name}: already signed in (reused saved session).`);
      return;
    }

    // Amazon can't be logged in by automation for this account (passkey-first;
    // Amazon silently rejects automated password submit; GraphQL is 403; there's
    // no device-code flow). So login is a manual one-off inside the window — sign
    // in however you like (password or scan the passkey QR with your phone). The
    // session then persists in ./chrome-profile and is reused for weeks.
    if (HEADLESS) throw new NotSignedInError(this.name);
    console.log(`${this.name}: not signed in — sign in to Amazon in the Chrome window.`);
    console.log(
      "\n>>> Finish signing in to Amazon in the Chrome window (any method).\n" +
      ">>> Waiting until the Luna claims page is logged in...\n"
    );
    while (!(await this.isLoggedIn(session))) await sleep(LOGIN_POLL_MS);
    console.log(`${this.name}: signed in. Session saved for next time.`);
  }

  async run(session: BrowserSession): Promise<ClaimResult[]> {
    await session.goto(CLAIMS_URL, { waitUntil: "networkidle2" });
    try {
      await session.waitForExpr(CARDS_PRESENT_SRC, NAV_READY_TIMEOUT_MS);
    } catch {
      console.log(`${this.name}: no claim cards appeared.`);
      return [];
    }
    await sleep(PAGE_SETTLE_MS); // let the full grid settle

    const discovered = await this.findOffers(session);
    console.log(`${this.name}: found ${discovered.length} game(s) on the claims page.`);

    const results: ClaimResult[] = [];
    for (const d of discovered) results.push(await this.claim(session, d));
    return results;
  }

  // --- internals ----------------------------------------------------------

  private async isLoggedIn(session: BrowserSession): Promise<boolean> {
    if (!session.url.includes("luna.amazon.com")) return false;
    try {
      const hasCards = await session.evaluateExpr<boolean>(CARDS_PRESENT_SRC);
      const signIn = await session.evaluateExpr<boolean>(SIGN_IN_PRESENT_SRC);
      return hasCards && !signIn;
    } catch {
      return false; // context destroyed mid-navigation (expected during login)
    }
  }

  // A claim card is an <a href="/claims/<slug>/dp/..."> whose text holds the
  // title, plus "Collected" when already claimed. Classify by that text.
  private findOffers(session: BrowserSession): Promise<(DiscoveredOffer & { state: OfferState })[]> {
    return session.evaluateExpr<(DiscoveredOffer & { state: OfferState })[]>(`(() => {
      const out = [];
      const seen = new Set();
      for (const a of document.querySelectorAll('a[href*="/claims/"][href*="/dp/"]')) {
        const href = a.getAttribute("href") || "";
        const slug = (href.match(/\\/claims\\/([^/]+)/) || [])[1] || href;
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);
        const text = (a.textContent || "").replace(/\\s+/g, " ").trim();
        if (!text) continue; // hero/featured card with no inline title — skip
        const collected = /Collected/i.test(text);
        const title = text.replace(/Collected.*/i, "").replace(/How to play.*/i, "").trim() || slug;
        out.push({ title, locator: href, state: collected ? "owned" : "claimable" });
      }
      return out;
    })()`);
  }

  private async claim(session: BrowserSession, d: DiscoveredOffer & { state: OfferState }): Promise<ClaimResult> {
    const offer: Offer = { title: d.title, locator: d.locator, state: d.state };
    if (offer.state === "owned") {
      console.log(`  ✓ ${offer.title} — already collected`);
      return { offer, outcome: "already-owned" };
    }
    // state === "claimable"
    console.log(`  ⚑ ${offer.title} — CLAIMABLE (claim step not yet wired)`);
    void session; // used once the claim flow below is implemented
    // TODO(claim): wire the actual claim. Could not verify on 2026-12-06 — every
    // game on the claims page was already "Collected", so no unclaimed card's
    // "Claim game" control was reachable. When an unclaimed game appears:
    //   1. an unclaimed card shows a "Claim game" button/link (match by text);
    //      open the card's detail page (its /claims/<slug>/dp/ href) or click the
    //      inline control, whichever carries the claim action.
    //   2. on the detail page, click the primary "Claim game" / "Get game" button.
    //   3. Luna may require linking the game's storefront (Epic/GOG/etc.) the
    //      first time — handle or surface that; later claims skip it.
    //   4. confirm the card flips to "Collected", then set outcome "claimed".
    // Note: Luna and Prime Gaming (gaming.amazon.com) share this Amazon login;
    // the Automa workflow's Prime Gaming nodes are a shape reference (stale selectors).
    return { offer, outcome: "skipped", detail: "claim step not implemented" };
  }
}
