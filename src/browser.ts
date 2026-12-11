// Browser lifecycle + the one abstraction sources depend on.
// SRP: this module owns launching/closing Chrome and nothing about any source.
import { addExtra } from "puppeteer-extra";
import puppeteerCore, { type Browser, type Page } from "puppeteer-core";
import StealthPlugin from "puppeteer-extra-plugin-stealth";
import {
  CHROME_PATH,
  CHROME_PROFILE,
  HEADLESS,
  REAL_USER_AGENT,
  REMOTE_DEBUGGING_PORT,
  USER_DATA_DIR,
} from "./config.ts";

/**
 * A live browser tab that sources drive. Sources depend on this seam, not on
 * Puppeteer directly (DIP) — so the driver can change (launch vs. connect, or a
 * fake in a test) without touching source logic. Kept to what sources actually use.
 */
export interface CookieSpec {
  name: string;
  value: string;
  domain: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
  expires?: number; // unix seconds
}

export interface BrowserSession {
  readonly url: string;
  goto(url: string, opts?: { waitUntil?: "domcontentloaded" | "networkidle2" }): Promise<void>;
  /** Evaluate a string expression in the page and return its serialisable result. */
  evaluateExpr<T>(expr: string): Promise<T>;
  /** Wait until a page expression is truthy, or throw on timeout. */
  waitForExpr(expr: string, timeoutMs: number): Promise<void>;
  /** Set cookies (used to inject an OAuth bearer so the session is authed without a login page). */
  setCookies(cookies: CookieSpec[]): Promise<void>;
  /** True if a cookie by this name exists for the given URL. */
  hasCookie(url: string, name: string): Promise<boolean>;
  /** Click the first element matching a CSS selector (for the claim step). */
  click(selector: string): Promise<void>;
}

/** Puppeteer-backed session. The only BrowserSession implementation today. */
class PuppeteerSession implements BrowserSession {
  constructor(private readonly page: Page) {}
  get url(): string { return this.page.url(); }
  async goto(url: string, opts?: { waitUntil?: "domcontentloaded" | "networkidle2" }): Promise<void> {
    await this.page.goto(url, { waitUntil: opts?.waitUntil ?? "domcontentloaded" });
  }
  // puppeteer's evaluate accepts a string expression at runtime; the typed
  // overload doesn't cover it, hence the cast confined to this one seam. We pass
  // string exprs (not functions) so tsx/esbuild's __name helper never leaks into
  // the page context.
  evaluateExpr<T>(expr: string): Promise<T> {
    return this.page.evaluate(expr as unknown as () => T);
  }
  async waitForExpr(expr: string, timeoutMs: number): Promise<void> {
    await this.page.waitForFunction(expr, { timeout: timeoutMs });
  }
  async setCookies(cookies: CookieSpec[]): Promise<void> {
    await this.page.setCookie(...cookies.map((c) => ({ path: "/", ...c })));
  }
  async hasCookie(url: string, name: string): Promise<boolean> {
    const cookies = await this.page.cookies(url);
    return cookies.some((c) => c.name === name && !!c.value);
  }
  async click(selector: string): Promise<void> {
    await this.page.click(selector);
  }
}

/** A launched browser plus its primary session; close() shuts Chrome down. */
export interface LaunchedBrowser {
  session: BrowserSession;
  close(): Promise<void>;
}

/** Launch real Chrome with the persisted clone profile and stealth patches. */
export async function launchBrowser(): Promise<LaunchedBrowser> {
  // puppeteer-extra's addExtra types predate puppeteer-core@24 (expects a dropped
  // createBrowserFetcher); the cast bridges that. Runtime is unaffected.
  const puppeteer = addExtra(puppeteerCore as unknown as Parameters<typeof addExtra>[0]);
  puppeteer.use(StealthPlugin());

  const browser: Browser = await puppeteer.launch({
    headless: HEADLESS,
    executablePath: CHROME_PATH,
    userDataDir: USER_DATA_DIR,
    // --disable-blink-features drops navigator.webdriver; stealth patches the rest.
    args: [
      `--profile-directory=${CHROME_PROFILE}`,
      `--remote-debugging-port=${REMOTE_DEBUGGING_PORT}`,
      "--disable-blink-features=AutomationControlled",
      // Headless Chrome's default UA contains "HeadlessChrome" — Cloudflare blocks
      // it ("Just a moment…"). A real UA + window size clears the challenge.
      `--user-agent=${REAL_USER_AGENT}`,
      "--window-size=1440,900",
      // WebGL is a big hCaptcha fingerprint signal; vogler/free-games-claimer disables
      // it to get fewer captchas at Epic login/checkout. No page we use needs it.
      "--disable-3d-apis",
    ],
    ignoreDefaultArgs: ["--enable-automation"], // removes the "automated software" tell
    defaultViewport: null, // use the real window size
  });

  const page = (await browser.pages())[0] ?? (await browser.newPage());
  await page.setUserAgent(REAL_USER_AGENT); // also override the page-level UA

  // Session cookies persist only on a graceful browser.close() (app-bound
  // re-encryption on exit). So make close idempotent and also run it on SIGINT/
  // SIGTERM — otherwise Ctrl+C orphans Chrome and the login is lost.
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    // browser.disconnected is true if the user already quit the window — nothing
    // to close gracefully then (and close() would throw).
    if (browser.connected) await browser.close().catch(() => {});
  };
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => {
      // Write synchronously — a buffered console.log can be lost before exit.
      process.stderr.write(`\nReceived ${sig} — closing Chrome gracefully to save the session...\n`);
      void close().finally(() => process.exit(0));
    });
  }

  return { session: new PuppeteerSession(page), close };
}
