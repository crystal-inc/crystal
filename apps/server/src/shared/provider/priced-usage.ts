/**
 * What ONE provider call cost, in provider-neutral vocabulary.
 *
 * The `costState` / `costUsd` pair is a discriminated union so §23.6:3918 — "a run
 * does not report `0.0000` when pricing or usage is unknown" — is unrepresentable-
 * if-violated at the SOURCE. Consumers widen it into their own shapes; the provider
 * layer does not know what a candidate, a run, or a branch is.
 *
 * Lives in `shared/` rather than in either feature because `features/ai` produces it
 * and `features/frontier-run` consumes it, and a feature may not import another
 * feature's internals.
 */
export type PricedUsage = {
  readonly inputTokens: number | null
  readonly outputTokens: number | null
} & (
  | { readonly costState: 'settled'; readonly costUsd: number }
  | { readonly costState: 'unknown'; readonly costUsd: null }
)
