// Epic discovery via API — no product-page scraping. The store's product pages
// can render signed-out even when we're logged in (session drops on deep nav),
// which made owned games look "claimable". These API calls are authoritative.
// Pattern from claabs/epicgames-freegames-node (free-games.ts).
import { EPIC_GRAPHQL_ENDPOINT, FREE_GAMES_PROMOTIONS_ENDPOINT } from "../config.ts";
import type { BrowserSession } from "../browser.ts";

/** A currently-free weekly giveaway from the promotions endpoint. */
export interface FreeGame {
  title: string;
  offerId: string;
  namespace: string;
  productSlug: string;
}

interface PromotionalOffer {
  startDate: string;
  endDate: string;
  discountSetting: { discountPercentage: number };
}
interface PromoElement {
  title: string;
  id: string;
  namespace: string;
  productSlug?: string;
  offerMappings?: { pageSlug: string }[];
  catalogNs?: { mappings?: { pageSlug: string; pageType: string }[] };
  promotions?: { promotionalOffers?: { promotionalOffers: PromotionalOffer[] }[] } | null;
}

/**
 * Fetch the current weekly free games from Epic's public promotions endpoint
 * (no auth). Returns the games that are free *right now* (0% discount, within
 * the active promo window).
 */
export async function getWeeklyFreeGames(): Promise<FreeGame[]> {
  const url = `${FREE_GAMES_PROMOTIONS_ENDPOINT}?locale=en-US&country=US&allowCountries=US`;
  const res = await fetch(url, { headers: { "content-type": "application/json" } });
  if (!res.ok) throw new Error(`freeGamesPromotions failed: ${res.status}`);
  const body = (await res.json()) as {
    data?: { Catalog?: { searchStore?: { elements?: PromoElement[] } } };
  };
  const elements = body.data?.Catalog?.searchStore?.elements ?? [];
  const now = new Date();

  const freeNow = elements.filter((el) =>
    (el.promotions?.promotionalOffers ?? []).some((group) =>
      group.promotionalOffers.some((p) => {
        const free = p.discountSetting.discountPercentage === 0;
        return free && new Date(p.startDate) <= now && now <= new Date(p.endDate);
      }),
    ),
  );

  return freeNow.map((el) => ({
    title: el.title,
    offerId: el.id,
    namespace: el.namespace,
    productSlug:
      el.catalogNs?.mappings?.find((m) => m.pageType === "productHome")?.pageSlug ??
      el.offerMappings?.[0]?.pageSlug ??
      el.productSlug ??
      "",
  }));
}

// The promotions listing's id/namespace is often NOT the purchasable offer (e.g.
// Skull and Bones: listing d5241c76…/641526…, real offer 0c05e088…/7b2e983c…).
// Checkout with the listing id shows ₹0 but the order fails. Resolve the real
// offer from the product page slug, as claabs does (getMappingByPageSlug).
// Runs in-browser: store GraphQL is behind Cloudflare.
const GET_MAPPING_BY_PAGE_SLUG_HASH =
  "781fd69ec8116125fa8dc245c0838198cdf5283e31647d08dfa27f45ee8b1f30";

/** Return the game with its real purchasable offer, or unchanged if no mapping. */
export async function resolveOffer(session: BrowserSession, game: FreeGame): Promise<FreeGame> {
  if (!game.productSlug) return game;
  const variables = { pageSlug: game.productSlug, locale: "en-US" };
  const extensions = { persistedQuery: { version: 1, sha256Hash: GET_MAPPING_BY_PAGE_SLUG_HASH } };
  const url =
    `${EPIC_GRAPHQL_ENDPOINT}?operationName=getMappingByPageSlug` +
    `&variables=${encodeURIComponent(JSON.stringify(variables))}` +
    `&extensions=${encodeURIComponent(JSON.stringify(extensions))}`;
  const expr = `fetch(${JSON.stringify(url)}, { credentials: "include", headers: { "content-type": "application/json" } }).then(r => r.text())`;
  const body = JSON.parse(await session.evaluateExpr<string>(expr)) as {
    data?: { StorePageMapping?: { mapping?: { mappings?: { offer?: { id: string; namespace: string } | null } } } };
  };
  const offer = body.data?.StorePageMapping?.mapping?.mappings?.offer;
  // ponytail: no mapping → keep listing ids. claabs falls back to a CMS product
  // lookup (older games); add that if a game ever has no page mapping.
  return offer ? { ...game, offerId: offer.id, namespace: offer.namespace } : game;
}

// GraphQL persisted query that validates a cart offer — tells us ownership.
const GET_OFFERS_VALIDATION_HASH =
  "3c9bb0f213f6d0cb6bf056e6b206ba166c8dd59d014618e4d59bff11689f403a";

interface OffersValidation {
  data?: {
    Entitlements?: {
      cartOffersValidation?: {
        missingPrerequisites?: unknown[];
        conflictingOffers?: unknown[];
        fullyOwnedOffers?: unknown[];
        unablePartiallyUpgradeOffers?: unknown[];
      };
    };
  };
  errors?: { message: string }[];
}

/**
 * Check whether the account already owns (or otherwise can't buy) an offer, via
 * GraphQL getOffersValidation. The call runs INSIDE the browser session (not a
 * Node fetch) because store.epicgames.com/graphql is behind Cloudflare, which
 * 403s non-browser requests — the browser already has Cloudflare clearance + the
 * EG1 session. Returns true if fully owned / unpurchasable (nothing to claim).
 */
export async function isOwned(
  session: BrowserSession,
  offerId: string,
  namespace: string,
): Promise<boolean> {
  const variables = { offers: [{ offerId, namespace }] };
  const extensions = { persistedQuery: { version: 1, sha256Hash: GET_OFFERS_VALIDATION_HASH } };
  const url =
    `${EPIC_GRAPHQL_ENDPOINT}?operationName=getOffersValidation` +
    `&variables=${encodeURIComponent(JSON.stringify(variables))}` +
    `&extensions=${encodeURIComponent(JSON.stringify(extensions))}`;
  // Run fetch in the page: credentials:"include" sends the EG1 session cookie.
  const expr = `fetch(${JSON.stringify(url)}, { credentials: "include", headers: { "content-type": "application/json" } }).then(r => r.text())`;
  const text = await session.evaluateExpr<string>(expr);
  const body = JSON.parse(text) as OffersValidation;
  if (body.errors?.length) throw new Error(body.errors[0]!.message);
  const v = body.data?.Entitlements?.cartOffersValidation;
  return Boolean(
    v?.missingPrerequisites?.length ||
      v?.conflictingOffers?.length ||
      v?.fullyOwnedOffers?.length ||
      v?.unablePartiallyUpgradeOffers?.length,
  );
}
