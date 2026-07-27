import { AppError } from '../../../shared/errors/base-error'

/**
 * Frontier-run domain errors. Each extends the cross-cutting `AppError` base and carries a stable
 * `code` + the HTTP status the transport maps it to. These live with the feature so `shared` stays
 * free of feature-specific subclasses.
 */

/** A requested aggregate transition is not in the §10.8 table. */
export class InvalidRunTransitionError extends AppError {
  readonly code = 'INVALID_RUN_TRANSITION'
  readonly httpStatus = 409
}

/** A terminal state was requested while a branch or a cost pool was still open (§10.8:2227–2232). */
export class TerminalStateNotAllowedError extends AppError {
  readonly code = 'TERMINAL_STATE_NOT_ALLOWED'
  readonly httpStatus = 409
}

/** A reservation would push committed + reserved + unknown past the run's `maxCostUsd`. */
export class CostBudgetExceededError extends AppError {
  readonly code = 'COST_BUDGET_EXCEEDED'
  readonly httpStatus = 402
}

/** The compare-and-swap on `revision` + `eventHeadHash` lost to a concurrent writer. */
export class ProjectionConflictError extends AppError {
  readonly code = 'PROJECTION_CONFLICT'
  readonly httpStatus = 409
}

/** An `outcome-unknown` branch was asked to settle through any path other than reconciliation. */
export class UnknownOutcomeUnresolvedError extends AppError {
  readonly code = 'UNKNOWN_OUTCOME_UNRESOLVED'
  readonly httpStatus = 409
}

/** Artifact dereference failed principal / tenant / workspace / owner / run / kind / expiry / hash. */
export class ArtifactAccessDeniedError extends AppError {
  readonly code = 'ARTIFACT_ACCESS_DENIED'
  readonly httpStatus = 403
}

export class RunNotFoundError extends AppError {
  readonly code = 'RUN_NOT_FOUND'
  readonly httpStatus = 404
}
