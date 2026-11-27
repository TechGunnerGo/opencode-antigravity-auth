# Progress: Fix Version Gate

- **Status**: COMPLETE
- **Commit**: `a1773a7` — pushed to `origin/main`

## Objective

Stop the backend rejecting our client identity with
"This version of Antigravity is no longer supported".

## Root Cause

`initAntigravityVersion()` took the **first source that answered**:

1. Auto-updater `https://antigravity-auto-updater-…` → `"Auto updater is running. Fixed Version: 2.0.6"`.
   `2.0.6` is a real release, but dated **May 22, 2026** (`rel-hub-2.0.6`) — a pinned
   deployment, not a "latest" feed. It always answered, so the changelog was never consulted.
2. Changelog `https://antigravity.google/changelog` → a 3.7 KB client-side redirect stub with
   **zero semvers**. Dead branch; could never contribute.
3. Fallback `1.18.3`.

The CLI identities were hardcoded and disconnected from the resolver entirely:
`antigravity/cli/1.4.0` and `antigravity/cli/1.1.24`.

## Ground Truth (2026-11-27)

| Identity | Advertised | Actual latest |
|---|---|---|
| hub (`Antigravity/<v>`) | 2.0.6 | **2.35.2** (`rel-hub-2.35.2`, Nov 25) |
| cli (`antigravity/cli/<v>`) | 1.4.0 / 1.1.24 | **1.5.16** (`rel-cli-1.5.16`, Nov 24) |

Corroborated by the Antigravity app's own About panel (`App version 2.35.2`) and the
changelog's structured release anchors. The first semver anywhere on the changelog page is
`7.3.5` (an Astro build artifact) — unanchored scraping is invalid.

## Changes

- `constants.ts` — two independent identity axes (hub, cli); monotonic setters;
  `compareVersions`; CLI user agents become getters; dead `ANTIGRAVITY_VERSION` and
  `ANTIGRAVITY_HEADERS` (a frozen import-time snapshot) deleted.
- `plugin/version.ts` — rewritten: single changelog fetch, anchor-based extraction
  (`#rel-hub-*`, `#rel-cli-*`), max-not-first resolution, monotonic floor, 256 KB capped
  streaming read, refresh coalescing + 60 s TTL, non-rejecting promise,
  `isVersionGateError()`, `requestVersionRefresh()`.
- `plugin/request.ts` — uses the getters; detects the gate error, sets
  `x-antigravity-version-gate`, logs `version-gate-rejected`, appends a `[Version Gate]`
  remediation block to the error body.
- `quota.ts`, `account-models.ts` — use `getArgonCliUserAgent()`.
- Tests: 18 new; resolver regression suite covers max-ordering, non-anchor semvers,
  auto-updater removal, network failure, monotonicity, rate limiting, coalescing, gate
  detection.
- Docs: `CHANGELOG.md`, `README.md`, `docs/TROUBLESHOOTING.md`.

## Verification

- `pnpm run typecheck` — clean
- `pnpm test` — 44 files / 1232 passed (25 todo)
- `pnpm run build` — clean
- Live resolver run against the real changelog: `2.35.2 / 1.5.16` in 1454 ms.

## Known Gap

The gate is evaluated **after** authentication (`fetchAvailableModels` returns 401 for every
User-Agent with a bogus token), so acceptance of `2.35.2` cannot be proven offline. If the
rejection persists after a restart, the next suspect is the identity *shape*
(`antigravity/cli/<v>` vs `antigravity/hub/<v>`), not the version.
