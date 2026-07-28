import { describe, expect, it } from 'vitest'
import type { FrontierRunStateKindV1 } from '@/contracts/frontier-run'
import { InvalidRunTransitionError } from '@/features/frontier-run/domain/frontier-run.errors'
import {
  ALLOWED_RUN_TRANSITIONS,
  assertRunTransitionAllowed,
  isRunTransitionAllowed,
} from '@/features/frontier-run/domain/transitions'

const ALL_KINDS: readonly FrontierRunStateKindV1[] = [
  'queued',
  'running',
  'cancelling',
  'needs-context',
  'succeeded',
  'partial',
  'failed',
  'cancelled',
  'outcome-unknown',
]

describe('aggregate transitions', () => {
  it('covers every state kind', () => {
    for (const kind of ALL_KINDS)
      expect(ALLOWED_RUN_TRANSITIONS[kind]).toBeDefined()
  })

  it('mirrors the spec table for queued', () => {
    expect([...ALLOWED_RUN_TRANSITIONS.queued].sort()).toEqual(
      ['cancelled', 'failed', 'needs-context', 'running'].sort(),
    )
  })

  it('mirrors the spec table for running', () => {
    expect([...ALLOWED_RUN_TRANSITIONS.running].sort()).toEqual(
      [
        'cancelling',
        'failed',
        'needs-context',
        'outcome-unknown',
        'partial',
        'succeeded',
      ].sort(),
    )
  })

  it('allows only cancelled and outcome-unknown out of cancelling', () => {
    expect([...ALLOWED_RUN_TRANSITIONS.cancelling].sort()).toEqual([
      'cancelled',
      'outcome-unknown',
    ])
  })

  it('lets reconciliation resume or finalize an outcome-unknown run', () => {
    expect([...ALLOWED_RUN_TRANSITIONS['outcome-unknown']].sort()).toEqual(
      [
        'cancelled',
        'cancelling',
        'failed',
        'partial',
        'running',
        'succeeded',
      ].sort(),
    )
  })

  it('makes every terminal state absorbing', () => {
    for (const kind of ['succeeded', 'partial', 'failed', 'cancelled'] as const) {
      expect(ALLOWED_RUN_TRANSITIONS[kind]).toEqual([])
      for (const to of ALL_KINDS)
        expect(isRunTransitionAllowed(kind, to)).toBe(false)
    }
  })

  it('throws a typed error on a disallowed transition', () => {
    expect(() => assertRunTransitionAllowed('queued', 'succeeded')).toThrow(
      InvalidRunTransitionError,
    )
    expect(() =>
      assertRunTransitionAllowed('running', 'succeeded'),
    ).not.toThrow()
  })

  it('never allows a self-transition', () => {
    for (const kind of ALL_KINDS)
      expect(isRunTransitionAllowed(kind, kind)).toBe(false)
  })
})
