// Composition root: build the browser, register sources, run each one.
// Adding a source (Prime, GOG, …) means adding it to SOURCES — nothing else here.
import { launchBrowser } from "./browser.ts";
import type { ClaimResult, GameSource } from "./model.ts";
import { NotSignedInError } from "./model.ts";
import { notifyDiscord } from "./notify.ts";
import { EpicSource } from "./sources/epic.ts";
import { LunaSource } from "./sources/luna.ts";

const SOURCES: GameSource[] = [new EpicSource(), new LunaSource()];

// Build a Discord message from a source's results, or null if nothing worth
// reporting (no claims, no failures — i.e. everything already owned).
function reportLine(source: GameSource, results: ClaimResult[]): string | null {
  const claimed = results.filter((r) => r.outcome === "claimed");
  const failed = results.filter((r) => r.outcome === "failed");
  if (claimed.length === 0 && failed.length === 0) return null;
  const lines = [`**${source.name}**`];
  for (const r of claimed) lines.push(`🎁 Claimed: ${r.offer.title}`);
  for (const r of failed) lines.push(`⚠️ Failed: ${r.offer.title}${r.detail ? ` — ${r.detail}` : ""}`);
  return lines.join("\n");
}

const { session, close } = await launchBrowser();

try {
  for (const source of SOURCES) {
    console.log(`\n=== ${source.name} ===`);
    try {
      await source.ensureLoggedIn(session);
      const results = await source.run(session);
      const claimed = results.filter((r) => r.outcome === "claimed").length;
      const owned = results.filter((r) => r.outcome === "already-owned").length;
      const pending = results.filter((r) => r.outcome === "skipped").length;
      const failed = results.filter((r) => r.outcome === "failed").length;
      console.log(
        `${source.name}: ${claimed} claimed, ${owned} already owned, ${pending} pending, ${failed} failed.`
      );
      const msg = reportLine(source, results);
      if (msg) await notifyDiscord(msg);
    } catch (err) {
      // One source failing (expired session, DOM change, …) shouldn't stop the
      // others. Alert on Discord and move on.
      if (err instanceof NotSignedInError) {
        console.error(`${source.name}: not signed in.`);
        await notifyDiscord(`🔒 **${source.name}**: session expired — run \`npm run claim\` headful to sign in again.`);
      } else {
        const detail = err instanceof Error ? err.message : String(err);
        console.error(`${source.name}: error — ${detail}`);
        await notifyDiscord(`⚠️ **${source.name}**: run failed — ${detail}`);
      }
    }
  }
} finally {
  await close(); // always close gracefully so sessions persist (see CLAUDE.md)
  console.log("\nDone.");
}
