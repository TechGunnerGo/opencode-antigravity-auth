# Progress: Fix Shared Project 429

- **Status**: COMPLETE

## Symptom (the decisive clue)

TG reported: *"Gemini's responding back when I prompt inside Antigravity"* — the
**official Antigravity app answers the same account fine**, while the plugin
returns:

```
AI.Error.RateLimit: Resource has been exhausted (e.g. check quota).
[Debug Info]
Requested Model: gemini-4-hydrogen
Effective Model: gemini-4-hydrogen-xhigh
Project: rising-fact-p41fc
Status: 429
```

That disproves "account quota exhausted." The account has quota; the plugin is
talking to the wrong project.

## Root Cause

`Project: rising-fact-p41fc` is `ANTIGRAVITY_DEFAULT_PROJECT_ID` — a **shared
fallback project** hardcoded across the Antigravity plugin ecosystem. Confirmed
by independent sources:

- DeepWiki (upstream): *"Fallback to shared default: rising-fact-p41fc when all
  else fails."*
- GitHub #157 / #532: persistent `403 … denied on …/projects/rising-fact-p41fc/…`
  while the same accounts work for other families.
- `@benjamolina/opencode-antigravity-guard` npm package exists specifically to
  work around this fallback.
- Multiple `discuss.ai.google.dev` ban/disable threads naming `rising-fact-p41fc`.

Google exhausts/bans this shared project, so requests fail with
`RESOURCE_EXHAUSTED` even though the user's own project (what the app uses) is
healthy.

### Why the plugin fell back

`ensureProjectContext` (`src/plugin/project.ts`) resolves in order:

1. `parts.managedProjectId` (stored) → used if present
2. `loadCodeAssist` → `cloudaicompanionProject`
3. `onboardUser` → provision
4. `parts.projectId` → else hardcoded `rising-fact-p41fc`

For TG, 1–3 all came up empty, so it used the shared fallback. Two contributing
defects:

- **`duetProject` poisoning**: `loadManagedProject(accessToken, parts.projectId
  ?? fallbackProjectId)` passed the shared fallback as the `duetProject` hint,
  which can make the backend resolve *against that shared project* instead of
  returning the user's own.
- **No override / silent fallback**: there was no way to pin a project, and the
  fallback was used silently (only a debug-level warn), so the failure looked
  like quota exhaustion.

## Fix

`src/plugin/project.ts`:
- New `getProjectIdOverride()` reads `ANTIGRAVITY_PROJECT_ID` (trimmed; blank →
  undefined).
- `resolveContext` honours the override **before** any discovery.
- `loadCodeAssist` is queried **without** a `duetProject` hint first; the shared
  fallback is only used as a retry hint if the first lookup yields nothing and
  the account has no explicit project id.

`src/plugin.ts`:
- `fetchAvailableModels` (line ~305) and `verifyAccountAccess` (line ~823) both
  honour `getProjectIdOverride()` first, so the override applies to the model
  list and the verification probe too — not just streaming.

## Tests

`src/plugin/project.test.ts` (new, 8 tests):
- `getProjectIdOverride` blank/trim/undefined.
- env override wins and skips fetch entirely.
- stored `managedProjectId` used without fetch.
- `loadCodeAssist` resolves the account's own project and persists it.
- first `loadCodeAssist` query carries **no** `duetProject` hint.
- falls back to `ANTIGRAVITY_DEFAULT_PROJECT_ID` only when everything fails.
- resolved context is cached (no re-fetch).

## Verification

- `tsc --noEmit -p tsconfig.build.json` → clean.
- `vitest run` → 45 files, **1268 passed** (was 1260; +8), 25 todo.

## Immediate guidance for TG

1. The `Project:` line in the next error tells the truth. If it still says
   `rising-fact-p41fc` after a restart, discovery isn't returning your project.
2. Pin your own project (find it in Google Cloud Console / Antigravity settings):
   `$env:ANTIGRAVITY_PROJECT_ID = "<your-project-id>"` then relaunch OpenCode.
3. Or re-authenticate (`opencode auth login`) and enter your project id when
   prompted, so it is stored in the refresh token.

## Residual

- Discovery itself may still fail for some accounts (auth scope / plan). The
  override is the guaranteed escape hatch; automatic resolution is improved but
  not provably fixed without a live credentialed run.
- `script/signature-continuity-probe.ts` and `script/ab-signature-scope.ts` still
  resolve project with the plain fallback; they are dev probes, not request-path
  code, and were intentionally left untouched.
