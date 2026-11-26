# Progress: Merge Upstream v2.0.0

- **Status**: COMPLETE

## Decisions (locked by TG)
- Strategy: **true merge commit** (`--no-ff`), not rebase/cherry-pick.
- Manifest: restore `bin` / `postinstall` / `link-bin` / `allowScripts`; version **2.0.0**.
- Lockfile: **pnpm is canonical** (adopt upstream); delete `package-lock.json`.
- Ship: **push to `origin/main`** after green.

## Safety net
- Tag: `pre-upstream-2.0.0`
- Branch: `backup/main-pre-upstream-sync`
- Upstream remote: `https://github.com/NightCorpse/opencode-antigravity-auth.git`

## Completed
- [x] Recon: remotes, divergence, file-level collision map
- [x] Proved upstream v2 layer is SDK-stale via throwaway worktree probe
- [x] Safety tag + backup branch
- [x] Merge `upstream/main` into `chore/merge-upstream-v2.0.0`
- [x] Resolved `src/v2.ts` + `src/v2.test.ts` as deleted (SDK 2.0.29+ incompatible)
- [x] Resolved `package.json`: version 2.0.0, kept exports + @ai-sdk/google, restored CLI wiring
- [x] Resolved `package-lock.json`: deleted (pnpm adopted)
- [x] Resolved `CHANGELOG.md`: fork work under [Unreleased], upstream under [2.0.0]
- [x] Resolved `account-manager-cli.ts`: kept in-memory quota semantics, rejected cachedQuota persistence
- [x] Ported `OPENCODE_ACTIVE_MODEL_DEFINITIONS` filtering into `plugin-v2.ts`
- [x] Rewrote account-manager-cli test to assert the in-memory invariant
- [x] Scoped the v2 integration credential test to exclude the token endpoint
- [x] pnpm install; regenerated lock; fixed `pnpm-workspace.yaml` (pnpm 12 clobbered it)
- [x] Validation under pnpm: typecheck PASS, build PASS, 44 files / 1214 tests PASS
- [x] Docs: README pnpm instructions, ARCHITECTURE fork-delta section

## Results
- Tests: 1120 -> **1214 passing** (+94), 25 todo, 0 failing
- `@opencode/plugin` resolved to **2.4.1** (was 2.0.29 under npm) and still typechecks

## Notes / risks
- Upstream `src/v2.ts` must never be reintroduced; port its semantics into `plugin-v2.ts`.
- SDK floated 2.0.29 -> 2.4.1 via the caret range. Lockfile pins it; consider `~2.4.1` if drift is a concern.
- Running `bin/cli.js` executes the live account manager against the real credential store.
