// The domain model: the vocabulary every source and the runner speak in.
import type { BrowserSession } from "./browser.ts";

/** Thrown by a source when it isn't signed in and can't prompt (headless). */
export class NotSignedInError extends Error {
  constructor(public readonly sourceName: string) {
    super(`${sourceName}: not signed in`);
    this.name = "NotSignedInError";
  }
}

/** Whether a free offer is already owned, still claimable, or unreadable. */
export type OfferState = "owned" | "claimable" | "unknown";

/** A free game offer discovered on a source. */
export interface Offer {
  /** Game title, e.g. "Strange Antiquities". */
  title: string;
  /** Source-specific locator for the offer (e.g. an Epic product path). */
  locator: string;
  /** Resolved once the offer has been inspected. */
  state: OfferState;
}

/** An offer before inspection — discovered, but state not yet read. */
export type DiscoveredOffer = Pick<Offer, "title" | "locator">;

/** What happened to one offer in a claim run. */
export interface ClaimResult {
  offer: Offer;
  outcome: "claimed" | "already-owned" | "skipped" | "failed";
  detail?: string;
}

/**
 * A place that gives away free games (Epic today; Prime, GOG, … later).
 *
 * The runner depends only on this contract (DIP): it calls `run` and reports
 * results, knowing nothing about any source's DOM. Adding a source means adding
 * a class that implements this — no change to the runner (OCP).
 */
export interface GameSource {
  /** Human-readable name for logs, e.g. "Epic Games". */
  readonly name: string;
  /**
   * Ensure the session is authenticated for this source, prompting a one-time
   * manual login if needed. Resolves once logged in.
   */
  ensureLoggedIn(session: BrowserSession): Promise<void>;
  /** Discover the current free offers and claim any that aren't owned. */
  run(session: BrowserSession): Promise<ClaimResult[]>;
}
