import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  BlindedEvaluatorAssignmentSchema,
  BlindedEvaluatorProgressSchema,
  BlindedEvaluatorSubmissionSchema,
  OpaqueStudyAssetRefSchema,
} from '../study-ui'

const HASH = 'a'.repeat(64)
const FORBIDDEN_EVALUATOR_VALUES = {
  executorId: 'executor-secret',
  representation: 'native-dsl-v1',
  representationLabel: 'Native DSL',
  traceId: 'trace-secret',
  filename: 'candidate-output.png',
  diagnosticBrowserRender: forbiddenAsset('diagnostic-render'),
  diagnosticBrowserPreview: forbiddenAsset('diagnostic-preview'),
  browserRender: forbiddenAsset('browser-render'),
  primaryNativePreview: forbiddenAsset('native-preview'),
  policy: { policyId: 'policy-secret' },
  policyId: 'policy-secret',
  model: { modelId: 'model-secret' },
  modelId: 'model-secret',
  results: [{ representation: 'native-dsl-v1', score: 1 }],
  decision: { kind: 'winner', representation: 'native-dsl-v1' },
} as const
const FORBIDDEN_EVALUATOR_KEYS = Object.keys(FORBIDDEN_EVALUATOR_VALUES) as (keyof typeof FORBIDDEN_EVALUATOR_VALUES)[]

describe('study UI wire invariants', () => {
  it('accepts only phase-consistent evaluator progress across bounded counts', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 100 }),
      fc.integer({ min: 0, max: 100 }),
      (assignedCount, requiredCount) => {
        const setup = {
          ...evaluatorProgress(),
          scope: { ...evaluatorProgress().scope, phase: 'setup' as const },
          assignedCount,
          submittedCount: 0,
          validCount: 0,
          requiredCount,
          coverageComplete: false,
        }
        const locked = {
          ...evaluatorProgress(),
          scope: { ...evaluatorProgress().scope, phase: 'coverage-locked' as const },
          assignedCount: Math.max(assignedCount, requiredCount),
          submittedCount: requiredCount,
          validCount: requiredCount,
          requiredCount,
          coverageComplete: true,
        }
        const completeCollecting = {
          ...locked,
          scope: { ...locked.scope, phase: 'collecting' as const },
        }

        expect(BlindedEvaluatorProgressSchema.safeParse(setup).success).toBe(true)
        expect(BlindedEvaluatorProgressSchema.safeParse({ ...setup, coverageComplete: true }).success).toBe(false)
        expect(BlindedEvaluatorProgressSchema.safeParse(completeCollecting).success).toBe(true)
        expect(BlindedEvaluatorProgressSchema.safeParse(locked).success).toBe(true)

        if (requiredCount > 0) {
          const incompleteLocked = {
            ...locked,
            submittedCount: requiredCount - 1,
            validCount: requiredCount - 1,
            coverageComplete: false,
          }
          const incompleteCollecting = {
            ...incompleteLocked,
            scope: { ...incompleteLocked.scope, phase: 'collecting' as const },
          }
          expect(BlindedEvaluatorProgressSchema.safeParse(incompleteCollecting).success).toBe(true)
          expect(BlindedEvaluatorProgressSchema.safeParse({ ...incompleteCollecting, coverageComplete: true }).success).toBe(false)
          expect(BlindedEvaluatorProgressSchema.safeParse(incompleteLocked).success).toBe(false)
          expect(BlindedEvaluatorProgressSchema.safeParse({ ...incompleteLocked, coverageComplete: true }).success).toBe(false)
        }
      },
    ), { numRuns: 200 })
  })

  it('roundtrips filename-like opaque asset and side IDs without deriving representation from value or order', () => {
    fc.assert(fc.property(
      fc.stringMatching(/^[A-Za-z0-9_-]{1,48}$/),
      fc.constantFrom('native-dsl-v1', 'html-css-v1', 'left', 'right', 'trace'),
      fc.constantFrom('png', 'json', 'trace'),
      (opaqueSuffix, misleadingPrefix, filenameExtension) => {
        const filenameLikeId = `${misleadingPrefix}-${opaqueSuffix}.${filenameExtension}`
        const input = evaluatorAssignment()
        const withMisleadingIds = {
          ...input,
          left: {
            sideId: `${filenameLikeId}-side-a`,
            asset: { ...input.left.asset, assetId: `${filenameLikeId}-asset-a` },
          },
          right: {
            sideId: `${filenameLikeId}-side-b`,
            asset: { ...input.right.asset, assetId: `${filenameLikeId}-asset-b` },
          },
        }

        const parsed = BlindedEvaluatorAssignmentSchema.parse(withMisleadingIds)
        const roundtripped = BlindedEvaluatorAssignmentSchema.parse(JSON.parse(JSON.stringify(parsed)))
        const swapped = BlindedEvaluatorAssignmentSchema.parse({ ...withMisleadingIds, left: withMisleadingIds.right, right: withMisleadingIds.left })

        expect(roundtripped).toEqual(parsed)
        expect(OpaqueStudyAssetRefSchema.parse(parsed.left.asset).assetId).toBe(`${filenameLikeId}-asset-a`)
        expect(parsed.left.sideId).toBe(`${filenameLikeId}-side-a`)
        expect(parsed.right.sideId).toBe(`${filenameLikeId}-side-b`)
        expect(swapped.left).toEqual(parsed.right)
        expect(swapped.right).toEqual(parsed.left)
        expect(swapped.left.sideId).not.toBe(swapped.right.sideId)
        expect(swapped.left.asset.assetId).not.toBe(swapped.right.asset.assetId)
        assertNoForbiddenKeys(parsed)
        assertNoForbiddenKeys(swapped)
      },
    ), { numRuns: 200 })
  })

  it('rejects every forbidden evaluator key at every assignment nesting level', () => {
    const input = evaluatorAssignment()
    const paths = [
      [],
      ['scope'],
      ['task'],
      ['left'],
      ['left', 'asset'],
      ['right'],
      ['right', 'asset'],
      ['rubric', 0],
    ] as const

    assertForbiddenKeyMatrix(input, paths, (candidate) => BlindedEvaluatorAssignmentSchema.safeParse(candidate).success)
  })

  it('rejects every forbidden evaluator key at every submission nesting level', () => {
    const input = evaluatorSubmission()
    const paths = [[], ['scope'], ['rubric', 0], ['attestation']] as const

    assertForbiddenKeyMatrix(input, paths, (candidate) => BlindedEvaluatorSubmissionSchema.safeParse(candidate).success)
  })

  it('rejects every forbidden evaluator key at every progress nesting level', () => {
    const input = evaluatorProgress()
    const paths = [[], ['scope']] as const

    assertForbiddenKeyMatrix(input, paths, (candidate) => BlindedEvaluatorProgressSchema.safeParse(candidate).success)
  })
})

function evaluatorAssignment() {
  const asset = (assetId: string) => ({
    assetId,
    mediaType: 'image/png' as const,
    sha256: HASH,
    expiresAt: '2026-07-18T13:00:00.000Z',
  })
  return {
    schemaVersion: 1 as const,
    kind: 'blinded-evaluator-assignment' as const,
    scope: { studyId: 'study-opaque', role: 'evaluator' as const, phase: 'collecting' as const },
    assignmentId: 'assignment-opaque',
    pairId: 'pair-opaque',
    task: { taskRef: 'task-opaque', prompt: 'Choose the stronger result.', constraints: ['Keep required content.'] },
    left: { sideId: 'side-q7', asset: asset('asset-q7') },
    right: { sideId: 'side-p2', asset: asset('asset-p2') },
    rubric: [{ rubricItemId: 'rubric-fit', prompt: 'How well does it satisfy the task?' }],
  }
}

function evaluatorSubmission() {
  return {
    schemaVersion: 1 as const,
    kind: 'blinded-evaluator-submission' as const,
    scope: { studyId: 'study-opaque', role: 'evaluator' as const, phase: 'collecting' as const },
    assignmentId: 'assignment-opaque',
    choice: 'tie' as const,
    rubric: [{ rubricItemId: 'rubric-fit', response: 'Comparable results.' }],
    confidence: 0.5,
    estimatedRepairMinutes: 10,
    attestation: { trainingComplete: true, conflictOfInterest: false, provenanceNote: 'Independent review.' },
  }
}

function evaluatorProgress() {
  return {
    schemaVersion: 1 as const,
    kind: 'blinded-evaluator-progress' as const,
    scope: { studyId: 'study-opaque', role: 'evaluator' as const, phase: 'collecting' as const },
    assignedCount: 8,
    submittedCount: 6,
    validCount: 5,
    requiredCount: 8,
    coverageComplete: false,
  }
}

function injectAtPath(input: unknown, path: readonly (string | number)[], key: string, value: unknown): unknown {
  const clone = structuredClone(input)
  let cursor = clone as Record<string | number, unknown>
  for (const segment of path) cursor = cursor[segment] as Record<string | number, unknown>
  cursor[key] = value
  return clone
}

function assertForbiddenKeyMatrix(
  input: unknown,
  paths: readonly (readonly (string | number)[])[],
  accepts: (candidate: unknown) => boolean,
): void {
  expect(accepts(input), 'baseline fixture must be valid before injecting forbidden keys').toBe(true)
  for (const key of FORBIDDEN_EVALUATOR_KEYS) {
    for (const path of paths) {
      const location = path.length === 0 ? '<root>' : path.join('.')
      expect(accepts(injectAtPath(input, path, key, FORBIDDEN_EVALUATOR_VALUES[key])), `${key} at ${location}`).toBe(false)
    }
  }
}

function collectObjectKeys(value: unknown, keys: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectObjectKeys(item, keys)
    return keys
  }
  if (value === null || typeof value !== 'object') return keys
  for (const [key, nestedValue] of Object.entries(value)) {
    keys.push(key)
    collectObjectKeys(nestedValue, keys)
  }
  return keys
}

function assertNoForbiddenKeys(value: unknown): void {
  const keys = collectObjectKeys(value)
  for (const forbiddenKey of FORBIDDEN_EVALUATOR_KEYS) expect(keys).not.toContain(forbiddenKey)
}

function forbiddenAsset(assetId: string) {
  return {
    assetId,
    mediaType: 'image/png' as const,
    sha256: HASH,
    expiresAt: '2026-07-18T13:00:00.000Z',
  }
}
