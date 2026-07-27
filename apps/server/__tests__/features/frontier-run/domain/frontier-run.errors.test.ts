import { describe, expect, it } from 'vitest'
import { AppError } from '@/shared/errors/base-error'
import {
  ArtifactAccessDeniedError,
  CostBudgetExceededError,
  InvalidRunTransitionError,
  ProjectionConflictError,
  RunNotFoundError,
  TerminalStateNotAllowedError,
  UnknownOutcomeUnresolvedError,
} from '@/features/frontier-run/domain/frontier-run.errors'

const cases = [
  [new InvalidRunTransitionError('x'), 'INVALID_RUN_TRANSITION', 409],
  [new TerminalStateNotAllowedError('x'), 'TERMINAL_STATE_NOT_ALLOWED', 409],
  [new CostBudgetExceededError('x'), 'COST_BUDGET_EXCEEDED', 402],
  [new ProjectionConflictError('x'), 'PROJECTION_CONFLICT', 409],
  [new UnknownOutcomeUnresolvedError('x'), 'UNKNOWN_OUTCOME_UNRESOLVED', 409],
  [new ArtifactAccessDeniedError('x'), 'ARTIFACT_ACCESS_DENIED', 403],
  [new RunNotFoundError('x'), 'RUN_NOT_FOUND', 404],
] as const

describe('frontier-run domain errors', () => {
  it.each(cases)(
    '%s carries a stable code and http status',
    (err, code, status) => {
      expect(err).toBeInstanceOf(AppError)
      expect(err.code).toBe(code)
      expect(err.httpStatus).toBe(status)
      expect(err.name).toBe(err.constructor.name)
    },
  )
})
