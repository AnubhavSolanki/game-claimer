// Epic device-code OAuth client — pure API, no browser. Logs in via Epic's
// official device-auth flow (used by the Fortnite launcher) instead of the
// captcha-guarded web login page. Tokens persist in EPIC_AUTH_FILE and refresh
// silently, so after a one-time approval the browser never sees a login page.
import { readFile, writeFile } from "node:fs/promises";
import {
  DEVICE_LOGIN_TIMEOUT_MS,
  EPIC_AUTH_FILE,
  EPIC_DEVICE_AUTH_ENDPOINT,
  EPIC_DEVICE_CLIENT_ID,
  EPIC_DEVICE_CLIENT_SECRET,
  EPIC_OAUTH_TOKEN_ENDPOINT,
} from "../config.ts";

/** The token fields the app uses from Epic's OAuth responses. */
export interface DeviceAuth {
  access_token: string;
  refresh_token: string;
  expires_at: string;
  refresh_expires_at: string;
  account_id: string;
  displayName?: string;
}

const BASIC_AUTH =
  "Basic " +
  Buffer.from(`${EPIC_DEVICE_CLIENT_ID}:${EPIC_DEVICE_CLIENT_SECRET}`).toString("base64");

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** POST to the OAuth token endpoint with form body + client basic auth. */
async function tokenRequest(body: Record<string, string>): Promise<Response> {
  return fetch(EPIC_OAUTH_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { authorization: BASIC_AUTH, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
  });
}

async function saveAuth(auth: DeviceAuth): Promise<void> {
  await writeFile(EPIC_AUTH_FILE, JSON.stringify(auth, null, 2), "utf8");
}

/** Read stored device-auth, or null if none/unreadable. */
export async function loadStoredAuth(): Promise<DeviceAuth | null> {
  try {
    return JSON.parse(await readFile(EPIC_AUTH_FILE, "utf8")) as DeviceAuth;
  } catch {
    return null;
  }
}

/** Renew via refresh_token. Returns fresh auth, or null if refresh is expired/invalid. */
export async function refreshAuth(stored: DeviceAuth): Promise<DeviceAuth | null> {
  if (new Date(stored.refresh_expires_at) <= new Date()) return null;
  const res = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: stored.refresh_token,
  });
  if (!res.ok) return null;
  const auth = (await res.json()) as DeviceAuth;
  await saveAuth(auth);
  return auth;
}

/**
 * Begin a device-code login: returns the URL the user approves in their own
 * browser, and a `poll()` that resolves with the auth once approved (or throws
 * on expiry). No browser automation — Epic's captcha never enters the picture.
 */
export async function startDeviceLogin(): Promise<{
  verificationUrl: string;
  userCode: string;
  poll: () => Promise<DeviceAuth>;
}> {
  // 1. client_credentials token → bearer for the deviceAuthorization call
  const ccRes = await tokenRequest({ grant_type: "client_credentials" });
  if (!ccRes.ok) throw new Error(`Epic client-credentials failed: ${ccRes.status}`);
  const cc = (await ccRes.json()) as { access_token: string };

  // 2. deviceAuthorization → the user-facing verification URL + device_code
  const daRes = await fetch(`${EPIC_DEVICE_AUTH_ENDPOINT}?prompt=login`, {
    method: "POST",
    headers: { authorization: `Bearer ${cc.access_token}` },
  });
  if (!daRes.ok) throw new Error(`Epic deviceAuthorization failed: ${daRes.status}`);
  const da = (await daRes.json()) as {
    verification_uri_complete: string;
    user_code: string;
    device_code: string;
    interval: number;
    expires_in: number;
  };

  const deadline = Date.now() + Math.min(da.expires_in * 1000, DEVICE_LOGIN_TIMEOUT_MS);
  const intervalMs = Math.max(da.interval, 1) * 1000;

  // 3. poll the device_code grant until the user approves
  const poll = async (): Promise<DeviceAuth> => {
    while (Date.now() < deadline) {
      await sleep(intervalMs);
      const res = await tokenRequest({ grant_type: "device_code", device_code: da.device_code });
      if (res.ok) {
        const auth = (await res.json()) as DeviceAuth;
        await saveAuth(auth);
        return auth;
      }
      const err = (await res.json().catch(() => ({}))) as { errorCode?: string };
      // Not approved yet — keep waiting. Any other error is fatal.
      if (!/authorization_pending|slow_down/.test(err.errorCode || "")) {
        throw new Error(`Epic device login failed: ${err.errorCode || res.status}`);
      }
    }
    throw new Error("Epic device login timed out (code not approved in time)");
  };

  return { verificationUrl: da.verification_uri_complete, userCode: da.user_code, poll };
}

/** Return a currently-valid auth: stored+refreshed if possible, else null. */
export async function getValidAuth(): Promise<DeviceAuth | null> {
  const stored = await loadStoredAuth();
  if (!stored) return null;
  // Access token still valid? Use it. Else try refresh.
  if (new Date(stored.expires_at) > new Date()) return stored;
  return refreshAuth(stored);
}
