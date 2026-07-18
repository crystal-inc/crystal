import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  BlindedEvaluatorAssignment,
  OpaqueStudyAssetRef,
  StudyCredentialScope,
  StudyPhase,
  StudyRole,
} from './study-ui'
import {
  STUDY_PHASES,
  STUDY_ROLES,
  STUDY_UI_LIMITS,
  AnalystCoverageSchema,
  BlindedEvaluatorAssignmentSchema,
  BlindedEvaluatorProgressSchema,
  BlindedEvaluatorSubmissionSchema,
  OpaqueStudyAssetRefSchema,
  OperatorStudyStatusSchema,
  PostUnblindingResultsSchema,
  StudyCredentialScopeSchema,
  StudyPhaseSchema,
  StudyRoleSchema,
} from './study-ui'

const HASH = 'a'.repeat(64)
const NOW = '2026-07-18T12:00:00.000Z'

describe('study UI access and redaction contracts', () => {
  it('freezes the exact role and phase vocabularies', () => {
    expect(STUDY_ROLES).toEqual(['operator', 'evaluator', 'analyst'])
    expect(STUDY_PHASES).toEqual(['setup', 'collecting', 'coverage-locked', 'unblinded', 'decided'])
    expect(Object.isFrozen(STUDY_ROLES)).toBe(true)
    expect(Object.isFrozen(STUDY_PHASES)).toBe(true)
    expect(StudyRoleSchema.options).toEqual(STUDY_ROLES)
    expect(StudyPhaseSchema.options).toEqual(STUDY_PHASES)
    expect(StudyRoleSchema.safeParse('admin').success).toBe(false)
    expect(StudyPhaseSchema.safeParse('results-ready').success).toBe(false)
    expectTypeOf<StudyRole>().toEqualTypeOf<'operator' | 'evaluator' | 'analyst'>()
    expectTypeOf<StudyPhase>().toEqualTypeOf<'setup' | 'collecting' | 'coverage-locked' | 'unblinded' | 'decided'>()
  })

  it('accepts only a strict, bounded credential scope', () => {
    const scope = { studyId: 'study-opaque', role: 'operator', phase: 'setup' } as const
    expect(StudyCredentialScopeSchema.parse(scope)).toEqual(scope)
    expect(StudyCredentialScopeSchema.safeParse({ ...scope, workspaceId: 'workspace-1' }).success).toBe(false)
    expect(StudyCredentialScopeSchema.safeParse({ ...scope, studyId: 's'.repeat(STUDY_UI_LIMITS.maxIdLength + 1) }).success).toBe(false)
    expectTypeOf(scope).toMatchTypeOf<StudyCredentialScope>()
  })

  it('accepts only the explicit role and phase capability matrix', () => {
    const accepted = [
      ...STUDY_PHASES.map((phase) => ({ studyId: 'study-opaque', role: 'operator', phase } as const)),
      ...(['setup', 'collecting', 'coverage-locked'] as const).map((phase) => ({ studyId: 'study-opaque', role: 'evaluator', phase } as const)),
      ...(['coverage-locked', 'unblinded', 'decided'] as const).map((phase) => ({ studyId: 'study-opaque', role: 'analyst', phase } as const)),
    ]
    const rejected = [
      { studyId: 'study-opaque', role: 'evaluator', phase: 'unblinded' },
      { studyId: 'study-opaque', role: 'evaluator', phase: 'decided' },
      { studyId: 'study-opaque', role: 'analyst', phase: 'setup' },
      { studyId: 'study-opaque', role: 'analyst', phase: 'collecting' },
    ]

    for (const scope of accepted) expect(StudyCredentialScopeSchema.safeParse(scope).success, JSON.stringify(scope)).toBe(true)
    for (const scope of rejected) expect(StudyCredentialScopeSchema.safeParse(scope).success, JSON.stringify(scope)).toBe(false)
  })

  it('keeps opaque PNG asset references exact, hash-bound, expiring, and strict', () => {
    const ref = asset('asset-q7')
    expect(OpaqueStudyAssetRefSchema.parse(ref)).toEqual(ref)
    expect(Object.keys(OpaqueStudyAssetRefSchema.parse(ref)).sort()).toEqual(['assetId', 'expiresAt', 'mediaType', 'sha256'])
    expect(OpaqueStudyAssetRefSchema.safeParse({ ...ref, mediaType: 'image/jpeg' }).success).toBe(false)
    expect(OpaqueStudyAssetRefSchema.safeParse({ ...ref, sha256: HASH.toUpperCase() }).success).toBe(false)
    expect(OpaqueStudyAssetRefSchema.safeParse({ ...ref, expiresAt: 'tomorrow' }).success).toBe(false)
    expect(OpaqueStudyAssetRefSchema.safeParse({ ...ref, url: 'https://example.test/native.png' }).success).toBe(false)
    expectTypeOf<OpaqueStudyAssetRef>().toEqualTypeOf<Readonly<typeof ref>>()
  })

  it('separates operator status from evaluator and analyst capabilities', () => {
    const status = operatorStatus()
    expect(OperatorStudyStatusSchema.parse(status)).toEqual(status)
    expect(OperatorStudyStatusSchema.safeParse({ ...status, scope: { ...status.scope, role: 'evaluator' } }).success).toBe(false)
    expect(OperatorStudyStatusSchema.safeParse({ ...status, startPaidStudy: true }).success).toBe(false)
    expect(OperatorStudyStatusSchema.safeParse({ ...status, costUsd: Number.POSITIVE_INFINITY }).success).toBe(false)
    expect(OperatorStudyStatusSchema.safeParse({ ...status, elapsedMs: -1 }).success).toBe(false)
  })

  it('accepts a blinded evaluator assignment with only opaque sides and native PNG refs', () => {
    const assignment = evaluatorAssignment()
    expect(BlindedEvaluatorAssignmentSchema.parse(assignment)).toEqual(assignment)
    expect(BlindedEvaluatorAssignmentSchema.safeParse({ ...assignment, scope: { ...assignment.scope, phase: 'unblinded' } }).success).toBe(false)
    expect(BlindedEvaluatorAssignmentSchema.safeParse({
      ...assignment,
      left: { ...assignment.left, sideId: assignment.right.sideId },
    }).success).toBe(false)
    expect(BlindedEvaluatorAssignmentSchema.safeParse({
      ...assignment,
      task: { ...assignment.task, constraints: Array.from({ length: STUDY_UI_LIMITS.maxConstraints + 1 }, () => 'constraint') },
    }).success).toBe(false)
  })

  it('trims nonblank evaluator text and rejects duplicate rubric item IDs', () => {
    const assignment = evaluatorAssignment()
    const parsed = BlindedEvaluatorAssignmentSchema.parse({
      ...assignment,
      task: { ...assignment.task, prompt: '  Choose the stronger result.  ', constraints: ['  Keep required content.  '] },
      rubric: [{ rubricItemId: 'rubric-fit', prompt: '  How well does it satisfy the task?  ' }],
    })

    expect(parsed.task.prompt).toBe('Choose the stronger result.')
    expect(parsed.task.constraints).toEqual(['Keep required content.'])
    expect(parsed.rubric[0]?.prompt).toBe('How well does it satisfy the task?')
    expect(BlindedEvaluatorAssignmentSchema.safeParse({
      ...assignment,
      task: { ...assignment.task, prompt: '   ' },
    }).success).toBe(false)
    expect(BlindedEvaluatorAssignmentSchema.safeParse({
      ...assignment,
      rubric: [assignment.rubric[0], assignment.rubric[0]],
    }).success).toBe(false)
  })

  it('accepts bounded blinded submissions and rejects impossible values', () => {
    const submission = evaluatorSubmission()
    expect(BlindedEvaluatorSubmissionSchema.parse(submission)).toEqual(submission)
    expect(BlindedEvaluatorSubmissionSchema.safeParse({ ...submission, choice: 'native-dsl-v1' }).success).toBe(false)
    expect(BlindedEvaluatorSubmissionSchema.safeParse({ ...submission, confidence: Number.NaN }).success).toBe(false)
    expect(BlindedEvaluatorSubmissionSchema.safeParse({ ...submission, confidence: 1.01 }).success).toBe(false)
    expect(BlindedEvaluatorSubmissionSchema.safeParse({
      ...submission,
      estimatedRepairMinutes: STUDY_UI_LIMITS.maxRepairMinutes + 1,
    }).success).toBe(false)
  })

  it('trims nonblank submission text and rejects duplicate rubric responses', () => {
    const submission = evaluatorSubmission()
    const parsed = BlindedEvaluatorSubmissionSchema.parse({
      ...submission,
      rubric: [{ rubricItemId: 'rubric-fit', response: '  The layout is clearer.  ' }],
      attestation: { ...submission.attestation, provenanceNote: '  Independent review.  ' },
    })

    expect(parsed.rubric[0]?.response).toBe('The layout is clearer.')
    expect(parsed.attestation.provenanceNote).toBe('Independent review.')
    expect(BlindedEvaluatorSubmissionSchema.safeParse({
      ...submission,
      rubric: [submission.rubric[0], submission.rubric[0]],
    }).success).toBe(false)
    expect(BlindedEvaluatorSubmissionSchema.safeParse({
      ...submission,
      attestation: { ...submission.attestation, provenanceNote: '   ' },
    }).success).toBe(false)
  })

  it('reports evaluator progress without carrying judgments or results', () => {
    const progress = evaluatorProgress()
    expect(BlindedEvaluatorProgressSchema.parse(progress)).toEqual(progress)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...progress, validCount: progress.submittedCount + 1 }).success).toBe(false)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...progress, submittedCount: progress.assignedCount + 1 }).success).toBe(false)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...progress, results: [] }).success).toBe(false)
  })

  it('supports replacement assignments and derives coverage completion from valid judgments', () => {
    const replacementProgress = {
      ...evaluatorProgress(),
      assignedCount: 10,
      submittedCount: 9,
      validCount: 8,
      requiredCount: 8,
      coverageComplete: true,
    }

    expect(BlindedEvaluatorProgressSchema.safeParse(replacementProgress).success).toBe(true)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...replacementProgress, coverageComplete: false }).success).toBe(false)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...replacementProgress, validCount: 7 }).success).toBe(false)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...replacementProgress, validCount: 9 }).success).toBe(false)
  })

  it('enforces evaluator progress invariants for setup and coverage-locked phases', () => {
    const setupProgress = {
      ...evaluatorProgress(),
      scope: { ...evaluatorProgress().scope, phase: 'setup' as const },
      assignedCount: 8,
      submittedCount: 0,
      validCount: 0,
      requiredCount: 8,
      coverageComplete: false,
    }
    const lockedProgress = {
      ...evaluatorProgress(),
      scope: { ...evaluatorProgress().scope, phase: 'coverage-locked' as const },
      assignedCount: 10,
      submittedCount: 9,
      validCount: 8,
      requiredCount: 8,
      coverageComplete: true,
    }

    expect(BlindedEvaluatorProgressSchema.safeParse(setupProgress).success).toBe(true)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...setupProgress, submittedCount: 1 }).success).toBe(false)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...setupProgress, submittedCount: 1, validCount: 1 }).success).toBe(false)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...setupProgress, coverageComplete: true }).success).toBe(false)
    expect(BlindedEvaluatorProgressSchema.safeParse({ ...setupProgress, requiredCount: 0 }).success).toBe(true)

    expect(BlindedEvaluatorProgressSchema.safeParse(lockedProgress).success).toBe(true)
    expect(BlindedEvaluatorProgressSchema.safeParse({
      ...lockedProgress,
      validCount: lockedProgress.requiredCount - 1,
      coverageComplete: false,
    }).success).toBe(false)
    expect(BlindedEvaluatorProgressSchema.safeParse({
      ...lockedProgress,
      validCount: lockedProgress.requiredCount - 1,
      coverageComplete: true,
    }).success).toBe(false)
  })

  it('keeps locked coverage available to analyst scopes throughout every post-lock phase', () => {
    const coverage = analystCoverage()
    for (const phase of ['coverage-locked', 'unblinded', 'decided'] as const) {
      const scopedCoverage = { ...coverage, scope: { ...coverage.scope, phase } }
      expect(AnalystCoverageSchema.parse(scopedCoverage)).toEqual(scopedCoverage)
    }
    expect(AnalystCoverageSchema.safeParse({ ...coverage, scope: { ...coverage.scope, role: 'operator' } }).success).toBe(false)
    expect(AnalystCoverageSchema.safeParse({ ...coverage, scope: { ...coverage.scope, phase: 'setup' } }).success).toBe(false)
    expect(AnalystCoverageSchema.safeParse({ ...coverage, scope: { ...coverage.scope, phase: 'collecting' } }).success).toBe(false)
    expect(AnalystCoverageSchema.safeParse({
      ...coverage,
      pairs: { ...coverage.pairs, covered: coverage.pairs.expected + 1 },
    }).success).toBe(false)
    expect(AnalystCoverageSchema.safeParse({
      ...coverage,
      coverageLock: { ...coverage.coverageLock, studyId: 'different-study' },
    }).success).toBe(false)
  })

  it('makes results unavailable without both the immutable coverage lock and explicit unblinding', () => {
    const results = postUnblindingResults()
    expect(PostUnblindingResultsSchema.parse(results)).toEqual(results)
    const { coverageLock: _coverageLock, ...withoutCoverageLock } = results
    const { unblinding: _unblinding, ...withoutUnblinding } = results
    expect(PostUnblindingResultsSchema.safeParse(withoutCoverageLock).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse(withoutUnblinding).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({ ...results, scope: { ...results.scope, phase: 'coverage-locked' } }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      unblinding: { ...results.unblinding, coverageLockId: 'different-lock' },
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      unblinding: { ...results.unblinding, studyId: 'different-study' },
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      coverageLock: { ...results.coverageLock, studyId: 'different-study' },
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      unblinding: { ...results.unblinding, coverageLockSha256: 'b'.repeat(64) },
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      coverageLock: { ...results.coverageLock, sha256: 'b'.repeat(64) },
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      unblinding: { ...results.unblinding, unblindedAt: '2026-07-18T11:59:59.999Z' },
    }).success).toBe(false)
  })

  it('requires a non-pending decision in the decided phase', () => {
    const results = postUnblindingResults()
    expect(PostUnblindingResultsSchema.safeParse({ ...results, decision: { kind: 'pending' } }).success).toBe(true)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      decision: { kind: 'winner', representation: 'native-dsl-v1' },
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      scope: { ...results.scope, phase: 'decided' },
      decision: { kind: 'pending' },
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      scope: { ...results.scope, phase: 'decided' },
      decision: { kind: 'winner', representation: 'native-dsl-v1' },
    }).success).toBe(true)
  })

  it('requires exactly both representation rows with equal positive pair counts', () => {
    const results = postUnblindingResults()

    expect(PostUnblindingResultsSchema.safeParse({ ...results, results: [results.results[0]] }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      results: [results.results[0], { ...results.results[0] }],
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      results: results.results.map((result) => ({ ...result, pairCount: 0 })),
    }).success).toBe(false)
    expect(PostUnblindingResultsSchema.safeParse({
      ...results,
      results: [results.results[0], { ...results.results[1], pairCount: results.results[1]!.pairCount - 1 }],
    }).success).toBe(false)
  })

  it('returns deeply frozen readonly contract families', () => {
    const parsedFamilies = [
      StudyCredentialScopeSchema.parse({ studyId: 'study-opaque', role: 'operator', phase: 'setup' }),
      OpaqueStudyAssetRefSchema.parse(asset('asset-q7')),
      OperatorStudyStatusSchema.parse(operatorStatus()),
      BlindedEvaluatorAssignmentSchema.parse(evaluatorAssignment()),
      BlindedEvaluatorSubmissionSchema.parse(evaluatorSubmission()),
      BlindedEvaluatorProgressSchema.parse(evaluatorProgress()),
      AnalystCoverageSchema.parse(analystCoverage()),
      PostUnblindingResultsSchema.parse(postUnblindingResults()),
    ]

    for (const family of parsedFamilies) assertDeepFrozen(family)

    const assignment = BlindedEvaluatorAssignmentSchema.parse(evaluatorAssignment())
    expect(() => (assignment.task.constraints as unknown as string[]).push('mutated')).toThrow(TypeError)
    expect(() => {
      (assignment.left as unknown as { sideId: string }).sideId = 'mutated'
    }).toThrow(TypeError)
    expectTypeOf<BlindedEvaluatorAssignment['task']['constraints']>().toEqualTypeOf<readonly string[]>()
  })
})

function asset(assetId: string) {
  return { assetId, mediaType: 'image/png' as const, sha256: HASH, expiresAt: '2026-07-18T13:00:00.000Z' }
}

function operatorStatus() {
  return {
    schemaVersion: 1 as const,
    kind: 'operator-status' as const,
    scope: { studyId: 'study-opaque', role: 'operator' as const, phase: 'collecting' as const },
    runId: 'run-opaque',
    stage: 'materializing' as const,
    status: 'running' as const,
    traceId: 'trace-opaque',
    elapsedMs: 2_500,
    inputTokens: 100,
    outputTokens: 40,
    costUsd: 0.25,
    primaryNativePreview: asset('native-preview'),
    diagnosticBrowserPreview: asset('diagnostic-preview'),
  }
}

function evaluatorAssignment() {
  return {
    schemaVersion: 1 as const,
    kind: 'blinded-evaluator-assignment' as const,
    scope: { studyId: 'study-opaque', role: 'evaluator' as const, phase: 'collecting' as const },
    assignmentId: 'assignment-opaque',
    pairId: 'pair-opaque',
    task: { taskRef: 'task-opaque', prompt: 'Choose the stronger result.', constraints: ['Keep all required content.'] },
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
    choice: 'left' as const,
    rubric: [{ rubricItemId: 'rubric-fit', response: 'The layout is clearer.' }],
    confidence: 0.8,
    estimatedRepairMinutes: 5,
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

function analystCoverage() {
  return {
    schemaVersion: 1 as const,
    kind: 'analyst-coverage' as const,
    scope: { studyId: 'study-opaque', role: 'analyst' as const, phase: 'coverage-locked' as const },
    coverageLock: { studyId: 'study-opaque', coverageLockId: 'lock-opaque', sha256: HASH, lockedAt: NOW },
    pairs: { expected: 24, evaluable: 20, incomplete: 4, covered: 24 },
    judgments: { required: 60, valid: 60, rejected: 3 },
  }
}

function postUnblindingResults() {
  return {
    schemaVersion: 1 as const,
    kind: 'post-unblinding-results' as const,
    scope: { studyId: 'study-opaque', role: 'analyst' as const, phase: 'unblinded' as const },
    coverageLock: { studyId: 'study-opaque', coverageLockId: 'lock-opaque', sha256: HASH, lockedAt: NOW },
    unblinding: {
      studyId: 'study-opaque',
      unblindingId: 'unblind-opaque',
      coverageLockId: 'lock-opaque',
      coverageLockSha256: HASH,
      unblindedAt: '2026-07-18T12:01:00.000Z',
    },
    results: [
      { representation: 'native-dsl-v1' as const, score: 0.6, interval: { lower: 0.52, upper: 0.68 }, pairCount: 24 },
      { representation: 'html-css-v1' as const, score: 0.4, interval: { lower: 0.32, upper: 0.48 }, pairCount: 24 },
    ],
    decision: { kind: 'pending' as const },
  }
}

function assertDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== 'object') return
  expect(Object.isFrozen(value)).toBe(true)
  for (const nestedValue of Object.values(value)) assertDeepFrozen(nestedValue)
}
