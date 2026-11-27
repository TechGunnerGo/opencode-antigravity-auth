/**
 * Remote Antigravity identity-version resolver.
 *
 * The backend version-gates the client identity we present:
 *
 *   hub → `Antigravity/<v>` and `antigravity/<v> <platform>` (App/IDE line)
 *   cli → `antigravity/cli/<v> (aidev_client; …)`          (the `agy` CLI line)
 *
 * A stale value is answered with "This version of Antigravity is no longer
 * supported", so we advertise the newest published release, resolved from the
 * official changelog and floored by the bundled fallbacks in `constants.ts`.
 *
 * Two rules make this failure-proof:
 *
 *   1. MAX, never first-success. The previous resolver took whichever source
 *      answered first, and the auto-updater answers with a pinned 2026-05 build
 *      (`rel-hub-2.0.6`). That permanently shadowed the real latest release, so
 *      the changelog was never consulted. It is also no longer a source at all:
 *      it reports a fixed deployment, not a "latest" feed.
 *
 *   2. MONOTONIC. A refresh may only raise a version. A failed fetch, a changed
 *      page layout or a garbage parse therefore degrades to the bundled floor
 *      instead of advertising something older than what we already had.
 *
 * The page is scanned by release anchor (`#rel-hub-<v>`, `#rel-cli-<v>`), not by
 * "first semver in the document": the first semver on the changelog is `7.3.5`,
 * an Astro build artifact, and an unanchored scan would happily adopt it.
 */

import {
  ANTIGRAVITY_CLI_VERSION_FALLBACK,
  ANTIGRAVITY_VERSION_FALLBACK,
  compareVersions,
  getAntigravityCliVersion,
  getAntigravityVersion,
  setAntigravityCliVersion,
  setAntigravityVersion,
} from "../constants";
import { createLogger } from "./logger";

/** Canonical changelog. The bare `/changelog` path serves a redirect stub with no versions. */
const CHANGELOG_URL = "https://antigravity.google/docs/changelog";

const FETCH_TIMEOUT_MS = 5000;

/**
 * Both anchor sets appear in the page navigation within the first ~110 KB, so
 * there is no reason to download the full ~1.5 MB document at startup.
 */
const MAX_SCAN_BYTES = 262_144;

/** Floor on refresh frequency, so a burst of gate errors cannot hammer Google. */
const REFRESH_MIN_INTERVAL_MS = 60_000;

const HUB_ANCHOR = /#rel-hub-(\d+\.\d+\.\d+)/g;
const CLI_ANCHOR = /#rel-cli-(\d+\.\d+\.\d+)/g;

interface ResolvedVersions {
  hub: string | null;
  cli: string | null;
}

let inflight: Promise<void> | null = null;
let lastRefreshAt = 0;

/**
 * Read at most `maxBytes` of a response body.
 *
 * Streams rather than buffering: the changelog is ~1.5 MB and startup blocks on
 * this call. Falls back to `text()` for response-like stubs without a body.
 */
async function readCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;

  try {
    while (bytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    // No-op when the stream already ended; prevents a dangling connection when
    // we stop early at the byte cap.
    void reader.cancel().catch(() => undefined);
  }

  return text;
}

/** Highest release published under the given anchor namespace. */
function latestAnchor(html: string, anchor: RegExp): string | null {
  let best: string | null = null;
  for (const match of html.matchAll(anchor)) {
    const version = match[1];
    if (!version) continue;
    if (best === null || compareVersions(version, best) > 0) best = version;
  }
  return best;
}

/** Greater of a scraped version and the bundled floor. */
function maxVersion(scraped: string | null, floor: string): string {
  return scraped !== null && compareVersions(scraped, floor) > 0 ? scraped : floor;
}

async function fetchVersions(): Promise<ResolvedVersions> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(CHANGELOG_URL, { signal: controller.signal });
    if (!response.ok) return { hub: null, cli: null };
    const html = await readCapped(response, MAX_SCAN_BYTES);
    return { hub: latestAnchor(html, HUB_ANCHOR), cli: latestAnchor(html, CLI_ANCHOR) };
  } catch {
    return { hub: null, cli: null };
  } finally {
    clearTimeout(timeout);
  }
}

async function resolve(): Promise<void> {
  lastRefreshAt = Date.now();

  const log = createLogger("version");
  const previousHub = getAntigravityVersion();
  const previousCli = getAntigravityCliVersion();

  const fetched = await fetchVersions();

  if (fetched.hub === null && fetched.cli === null) {
    // Both axes failed to resolve; the bundled floors stay in force.
    log.info("version-resolve-failed", { hub: previousHub, cli: previousCli });
    return;
  }

  const hub = maxVersion(fetched.hub, ANTIGRAVITY_VERSION_FALLBACK);
  const cli = maxVersion(fetched.cli, ANTIGRAVITY_CLI_VERSION_FALLBACK);

  const hubChanged = setAntigravityVersion(hub);
  const cliChanged = setAntigravityCliVersion(cli);

  if (hubChanged || cliChanged) {
    log.info("version-updated", {
      hub: getAntigravityVersion(),
      cli: getAntigravityCliVersion(),
      previousHub,
      previousCli,
      source: "changelog",
    });
  } else {
    log.debug("version-unchanged", { hub, cli });
  }
}

/**
 * Resolve the newest published identity versions.
 *
 * Concurrent callers share one in-flight request. Failures are swallowed by
 * design: the bundled floors are always valid identities.
 */
export async function refreshAntigravityVersions(
  options: { force?: boolean } = {},
): Promise<void> {
  if (!options.force && Date.now() - lastRefreshAt < REFRESH_MIN_INTERVAL_MS) return;
  if (inflight) {
    await inflight;
    return;
  }

  // A version lookup must never be able to fail plugin startup, so the promise
  // is made non-rejecting here rather than trusting every callee.
  inflight = resolve().catch(() => undefined);
  try {
    await inflight;
  } finally {
    inflight = null;
  }
}

/**
 * Fetch the latest Antigravity identity versions and raise the globals.
 * Called once at plugin startup; safe to call before the logger is ready.
 */
export async function initAntigravityVersion(): Promise<void> {
  await refreshAntigravityVersions({ force: true });
}

/**
 * Re-resolve in the background after the backend rejects our identity.
 *
 * Fire-and-forget and rate-limited: the caller is an error path, and a burst of
 * rejections must not turn into a burst of requests.
 */
export function requestVersionRefresh(): void {
  void refreshAntigravityVersions().catch(() => undefined);
}

const VERSION_GATE_PATTERNS: readonly RegExp[] = [
  /no longer supported/i,
  /https:\/\/antigravity\.google\/download/i,
];

/**
 * True when a backend error means our client identity was rejected as too old.
 *
 * Matched on message text, not HTTP status: the gate's status code has changed
 * across releases, while the wording has not.
 */
export function isVersionGateError(message: string): boolean {
  if (!/antigravity/i.test(message)) return false;
  return VERSION_GATE_PATTERNS.some((pattern) => pattern.test(message));
}
