# Progress: Add Gemini 4 Families

- **Status**: COMPLETE
- **Predecessor**: `tasks/Fix Version Gate/progress.md` (the version gate was a separate defect)

## Objective

Stop `404 Requested entity was not found` on `gemini-4-hydrogen`, and make every
Gemini 4 family resolvable without a hardcoded per-model route.

## Root Cause

Only Argon had a rewrite to a tier-suffixed backend id. Every other Gemini 4
model was forwarded **verbatim**, so `gemini-4-hydrogen` reached the backend as a
bare id the Antigravity endpoint does not serve.

The 404 was **not** an entitlement problem: the official model page lists Gemini 4
Hydrogen as available on Free & Plus, Pro, Ultra, and Enterprise.

## Ground Truth (2026-11-28, `antigravity.google/docs/models`)

The Antigravity backend addresses Gemini 4 by `gemini-4-<family>-<level>`; the
public Gemini API uses the bare family id. Levels per family:

| Family | Levels | Availability |
|---|---|---|
| Neon | low, medium, high, **xhigh** | Pro / Ultra / Enterprise |
| Carbon | low, medium, high | Pro / Ultra / Enterprise |
| Argon | low, medium, high | Ultra / Enterprise; leaving Nov 30, 2026 |
| Hydrogen | low, medium, high, **xhigh** | **every plan** |

Corroborating evidence:
- `--model gemini-4-neon-xhigh` is documented verbatim in the CLI section — the
  tier-suffixed convention, stated by Google.
- "Gemini 4 Neon and Gemini 4 Hydrogen add a fourth level labeled Extra … (`xhigh`
  in the Antigravity CLI, such as `--model gemini-4-neon-xhigh` or `--effort xhigh`)".
- Enterprise Orchestrator "runs Gemini 4 Carbon (High) as the planner paired with
  Gemini 4 Hydrogen (High) as the executor" — both tier-suffixed.
- Default level is Medium for every family.

## Changes

- `transform/gemini.ts` — replaced `isGemini4ArgonModel` with a family table:
  `GEMINI4_FAMILIES`, `Gemini4Family`, `Gemini4Level`, `GEMINI4_FAMILY_LEVELS`,
  `GEMINI4_DEFAULT_LEVEL`, `parseGemini4Model`, `isGemini4Model`,
  `getGemini4Family`, `isGemini4Level`, `gemini4FamilyLabel`,
  `gemini4LevelsLabel`, `gemini4BackendId`. `minimal` stays matchable so it can be
  rejected with a precise message.
- `transform/types.ts` — `ThinkingTier` gains `xhigh`.
- `transform/model-resolver.ts` — one family-driven resolver
  (`resolveAntigravityGemini4BackendModel`, replacing the Argon-only version);
  `BudgetTier` keeps the numeric-budget table total so `xhigh` cannot reach it by
  construction rather than by a runtime guard.
- `request.ts` — all 13 `isGemini4ArgonModel` decision points become
  `isGemini4Model`; `ensureDefaultGeminiThinkingLevel` validates against the
  family's own level set; the signature cache key partitions by family
  (`gemini-4-<family>`) so switching variants reuses cached signatures.
- `config/models.ts` — `antigravity-gemini-4-hydrogen` added to the catalog and the
  active set; `ModelThinkingLevel` gains `xhigh`.
- **`xhigh` leak paths closed** — five hardcoded `-(minimal|low|medium|high)`
  strips needed `xhigh` or the suffix leaked through: the `agy-sdk` public-API
  path, `mapAntigravityModelToPublicApi`'s caller, `accountModelAvailability`
  (both regexes), `canRouteAsPublicGeminiApiModel`, and the signature cache key.
- Docs: `README.md` (table, routing note, copy-paste JSON), `docs/MODEL-VARIANTS.md`
  (family level matrix + Hydrogen example), `CHANGELOG.md`.

## Verification

- `pnpm run typecheck` — clean
- `pnpm test` — **44 files / 1258 passed** (25 todo) — 26 new tests
- `pnpm run build` — clean
- Live run through `prepareAntigravityRequest`:

| Requested | Effective | Body id | thinkingLevel |
|---|---|---|---|
| `gemini-4-hydrogen` | `gemini-4-hydrogen-medium` | same | medium |
| `antigravity-gemini-4-hydrogen-xhigh` | `gemini-4-hydrogen-xhigh` | same | xhigh |
| `antigravity-gemini-4-hydrogen` + variant `xhigh` | `gemini-4-hydrogen-xhigh` | same | xhigh |
| `antigravity-gemini-4-neon` + variant `xhigh` | `gemini-4-neon-xhigh` | same | xhigh |
| `antigravity-gemini-4-carbon` + variant `high` | `gemini-4-carbon-high` | same | high |

Rejections: `carbon-xhigh`, `argon-xhigh`, `hydrogen-minimal` all throw with the
family's allowed set. Identity: `antigravity/cli/1.5.16`.

## Deliberate Scope Limits

- **Neon and Carbon are not in the catalog.** They resolve correctly if a user
  configures them by hand, but they are Pro+ only, so they are a product decision,
  not a technical one.
- **Argon stays in the catalog** even though it leaves the product on 2026-11-30.
  Removing it is a separate decision and would silently break existing configs.
- The six duplicated tier-suffix regexes were patched in place rather than
  consolidated. A shared constant is a worthwhile follow-up but carries its own
  blast radius.

## Known Gap

The backend's acceptance of `gemini-4-hydrogen-medium` cannot be proven offline —
that requires a live authenticated call. The evidence is the documented CLI
convention plus the fact that the identical shape already works for Argon.
