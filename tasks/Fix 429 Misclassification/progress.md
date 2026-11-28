# Progress: Fix 429 Misclassification

- **Status**: COMPLETE

## Symptom

After the Gemini 4 family fix, `gemini-4-hydrogen-xhigh` lowered correctly
(`Effective Model: gemini-4-hydrogen-xhigh`) but the request failed with:

```
AI.Error.RateLimit: Resource has been exhausted (e.g. check quota).
[Debug Info]
Requested Model: gemini-4-hydrogen
Effective Model: gemini-4-hydrogen-xhigh
Project: rising-fact-p41fc
Status: 429
```

Contradiction: the Antigravity Starter plan showed **Gemini Weekly Limit 98%
remaining**, and `gemini-3.8-flash-high` (a model that worked before) returned
429 at the same moment. Account-wide transient, not per-model quota.

## Root Cause

`parseRateLimitReason` (`src/plugin/accounts.ts`) had a **dead predicate**:

```ts
if (lower.includes("capacity") || lower.includes("overloaded") ||
    lower.includes("resource exhausted")) {   // never matches
  return "MODEL_CAPACITY_EXHAUSTED";
}
```

Google's message is `"Resource has been exhausted (e.g. check quota)."` — the
interpolated `"has been"` sits between `resource` and `exhausted`, so
`includes("resource exhausted")` is false. The text fell through to
`includes("exhausted")` and was classified as `QUOTA_EXHAUSTED`.

Downstream consequence in `src/plugin.ts` (429 block):

- `attempt === 1 && rateLimitReason !== "QUOTA_EXHAUSTED"` → false → the 1s
  quick retry is skipped.
- `markRateLimitedWithReason(..., "QUOTA_EXHAUSTED")` → escalating backoff
  `60s → 5m → 30m → 2h`.
- Single account → `All 1 account(s) rate-limited for gemini`. Family dark.

## Evidence

- `opencode.log` contains the generic message with **no** `details[]`,
  `google.rpc.ErrorInfo`, `google.rpc.RetryInfo`, or `quotaResetDelay`. There is
  no structured reason to trust — text scanning is the only signal.
- `gemini-3.8-flash-high` 429'd at the same time → not model-specific.
- 98% weekly remaining → not weekly exhaustion.

## Fix

- `parseRateLimitReason` now matches
  `/resource[\s_]+(?:has[\s_]+been[\s_]+)?exhausted/` (covers
  `resource exhausted`, `resource has been exhausted`, `resource_exhausted`,
  and lowercased `RESOURCE_EXHAUSTED`) as `MODEL_CAPACITY_EXHAUSTED`.
- Bare quota wording (`Quota has been exhausted`, `… exhausted your quota …`)
  remains `QUOTA_EXHAUSTED`.

### Why capacity, not quota (asymmetric harm)

The generic body is ambiguous — Google uses `RESOURCE_EXHAUSTED` for both
transient capacity and spent allowance. Without `ErrorInfo.reason` we must pick
a default:

- Misclassify transient → quota: lock out for up to **2 hours** on a momentary
  blip. Catastrophic UX on a single-account Free plan.
- Misclassify quota → capacity: 3 quick retries (`1s/2s/4s`), fingerprint
  regeneration, then a bounded capacity cooldown (~45s). Recovers instantly
  when a transient blip clears, and still locks (shorter) on real exhaustion.

The capacity path still marks the account limited after its retry budget
(`src/plugin.ts:2802`), so this is not a retry-forever loop.

## Tests

`src/plugin/accounts.test.ts` — new regression block:

- `"Resource has been exhausted (e.g. check quota)."` @ 429 → capacity
- `"Resource exhausted"` / `"RESOURCE_EXHAUSTED"` / `"resource_exhausted"` → capacity
- `"Quota has been exhausted"` / `"… exhausted your quota …"` → quota

## Verification

- `tsc --noEmit -p tsconfig.build.json` → clean.
- `vitest run` → 44 files, **1260 passed** (was 1258; +2), 25 todo.

## Residual (known, not fixed here)

- When capacity retries exhaust, `markRateLimitedWithReason` uses the ~45s
  capacity backoff even if the quota was genuinely spent, so a truly exhausted
  weekly allowance retries every ~45s instead of locking for the window. This is
  a conservative trade-off favoring recovery over silence; revisit only if a
  real 0%-remaining report shows a hammer loop.
