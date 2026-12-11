// Discord notifications. SRP: this module owns posting to the webhook; callers
// just say what happened. No-ops quietly if DISCORD_WEBHOOK_URL isn't set, so
// the claimer still runs without Discord configured.
const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

/** Post a plain message to the configured Discord webhook, if any. */
export async function notifyDiscord(content: string): Promise<void> {
  if (!WEBHOOK_URL) return;
  try {
    const res = await fetch(WEBHOOK_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content }),
    });
    if (!res.ok) console.error(`Discord webhook failed: ${res.status} ${res.statusText}`);
  } catch (err) {
    // Never let a notification failure break a claim run.
    console.error("Discord webhook error:", err instanceof Error ? err.message : err);
  }
}
