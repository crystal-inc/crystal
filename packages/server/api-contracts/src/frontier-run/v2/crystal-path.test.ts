import { describe, expect, it } from 'vitest';
import {
  CRYSTAL_RESUME_CHECKPOINT_BINDING,
  GrantOwnershipCommandSchema,
  ResumeCommandSchema,
  ReplayableRunEventPayloadSchema,
  ReplayableRunEventSchema,
  RunCommandSchema,
  RunOutcomeSchema,
  RunRequestSchema,
  RunSnapshotSchema,
  RunStartPolicySchema,
  RUN_COMMAND_KINDS,
} from './index';
import {
  validOutcomeCommon,
  validRunRequest,
  validSnapshot,
  validReplayableEvent,
  validSnapshotFences,
  validTerminalSnapshot,
} from './_crystalFixtures';

const stateHash = 'sha256:' + 'a'.repeat(64);

const crystalOutcome = () => ({
  ...validOutcomeCommon(),
  code: 'CRYSTAL_APPLIED' as const,
  canonicalVersionTruth: {
    kind: 'LOOKUP' as const,
    authoritativeLookupReceiptId: 'r1',
    checkedAt: new Date().toISOString(),
  },
  derivedCanonicalVersionChanged: true as const,
  payload: {
    kind: 'CRYSTAL_APPLICATION' as const,
    createdRootIds: ['hero'],
    steps: 2,
    lastAppliedServerSequence: 12,
    stateHash,
    stopReason: 'completed' as const,
  },
});

describe('crystal authoring request', () => {
  it('defaults authoring to candidate with no owned roots', () => {
    const parsed = RunRequestSchema.parse(validRunRequest());
    expect(parsed.authoring).toBe('candidate');
    expect(parsed.ownedRootIds).toEqual([]);
  });

  it('accepts crystal authoring with owned roots and caps them at 256', () => {
    expect(
      RunRequestSchema.parse(
        validRunRequest({ authoring: 'crystal', ownedRootIds: ['hero'] }),
      ).ownedRootIds,
    ).toEqual(['hero']);
    expect(
      RunRequestSchema.safeParse(
        validRunRequest({
          authoring: 'crystal',
          ownedRootIds: Array.from({ length: 257 }, (_, i) => `r${i}`),
        }),
      ).success,
    ).toBe(false);
  });

  it('refuses crystal authoring without a named page', () => {
    const result = RunRequestSchema.safeParse(
      validRunRequest({ authoring: 'crystal', logicalPageId: undefined }),
    );
    expect(result.success).toBe(false);
    expect(
      result.success ||
        result.error.issues.some((issue) => issue.path[0] === 'logicalPageId'),
    ).toBe(true);
  });
});

describe('GRANT_OWNERSHIP', () => {
  it('is a command kind with fences and 1..256 root ids', () => {
    expect(RUN_COMMAND_KINDS).toContain('GRANT_OWNERSHIP');
    const command = {
      ...validSnapshotFences(),
      schemaVersion: 1,
      commandId: 'c1',
      runId: 'run-1',
      kind: 'GRANT_OWNERSHIP',
      rootIds: ['hero'],
    };
    expect(GrantOwnershipCommandSchema.parse(command).rootIds).toEqual([
      'hero',
    ]);
    expect(RunCommandSchema.parse(command).kind).toBe('GRANT_OWNERSHIP');
    expect(
      GrantOwnershipCommandSchema.safeParse({ ...command, rootIds: [] })
        .success,
    ).toBe(false);
    expect(
      GrantOwnershipCommandSchema.safeParse({
        ...command,
        rootIds: Array.from({ length: 257 }, (_, i) => `r${i}`),
      }).success,
    ).toBe(false);
  });

  it('can be advertised in a snapshot alongside every other command', () => {
    expect(
      RunSnapshotSchema.parse(
        validSnapshot({ allowedCommands: [...RUN_COMMAND_KINDS] }),
      ).allowedCommands,
    ).toContain('GRANT_OWNERSHIP');
  });
});

describe('RESUME of a crystal run', () => {
  const resume = (binding: Record<string, unknown>) => ({
    ...validSnapshotFences(),
    schemaVersion: 1,
    commandId: 'c1',
    runId: 'run-1',
    kind: 'RESUME',
    ...binding,
  });

  it('parses with the shared no-checkpoint binding a crystal run has in place of a checkpoint', () => {
    const parsed = RunCommandSchema.parse(
      resume(CRYSTAL_RESUME_CHECKPOINT_BINDING),
    );
    expect(parsed).toMatchObject({
      kind: 'RESUME',
      checkpointId: 'no-checkpoint',
      checkpointHash: 'sha256:' + '0'.repeat(64),
    });
  });

  it('still parses a candidate RESUME that names its checkpoint', () => {
    const parsed = ResumeCommandSchema.parse(
      resume({ checkpointId: 'checkpoint-1', checkpointHash: stateHash }),
    );
    expect(parsed.checkpointId).toBe('checkpoint-1');
  });
});

describe('PATCH_APPLIED and OWNERSHIP_CHANGED', () => {
  it('parse with their bounds', () => {
    const patch = ReplayableRunEventPayloadSchema.parse({
      kind: 'PATCH_APPLIED',
      stepId: 's1',
      toolCallId: 't1',
      tool: 'insert',
      label: 'Agent: insert Hero',
      affectedIds: ['hero'],
      createdRootIds: ['hero'],
      serverSequence: 12,
      stateHash,
      overriddenByUser: [{ nodeId: 'title', attr: 'x' }],
    });
    expect(patch.kind).toBe('PATCH_APPLIED');
    expect(
      ReplayableRunEventPayloadSchema.safeParse({
        ...patch,
        label: 'x'.repeat(81),
      }).success,
    ).toBe(false);
    expect(
      ReplayableRunEventPayloadSchema.safeParse({ ...patch, tool: 'move' })
        .success,
    ).toBe(false);
    expect(
      ReplayableRunEventPayloadSchema.parse({
        kind: 'OWNERSHIP_CHANGED',
        ownedRootIds: ['hero'],
        cause: 'GRANT',
      }).kind,
    ).toBe('OWNERSHIP_CHANGED');
    expect(
      ReplayableRunEventPayloadSchema.safeParse({
        kind: 'OWNERSHIP_CHANGED',
        ownedRootIds: ['hero'],
        cause: 'OTHER',
      }).success,
    ).toBe(false);
  });
});

describe('crystal events on the replay stream', () => {
  it('classify as DURABLE, never PREVIEW', () => {
    const ownership = {
      kind: 'OWNERSHIP_CHANGED',
      ownedRootIds: ['hero'],
      cause: 'START',
    };
    expect(
      ReplayableRunEventSchema.parse(validReplayableEvent(ownership))
        .classification,
    ).toBe('DURABLE');
    expect(
      ReplayableRunEventSchema.safeParse(
        validReplayableEvent(ownership, 'PREVIEW'),
      ).success,
    ).toBe(false);
  });
});

describe('CRYSTAL_APPLIED outcome and snapshot fields', () => {
  it('parses a crystal outcome and the new snapshot fields', () => {
    const outcome = RunOutcomeSchema.parse(crystalOutcome());
    expect(outcome.code).toBe('CRYSTAL_APPLIED');
    const snapshot = RunSnapshotSchema.parse({
      ...validSnapshot(),
      authoring: 'crystal',
      ownedRootIds: ['hero'],
      lastAppliedServerSequence: 12,
    });
    expect(snapshot.ownedRootIds).toEqual(['hero']);
    expect(snapshot.authoring).toBe('crystal');
    expect(snapshot.lastAppliedServerSequence).toBe(12);
  });

  it('keeps historical snapshots valid without the new fields', () => {
    const snapshot = RunSnapshotSchema.parse(validSnapshot());
    expect(snapshot.ownedRootIds).toEqual([]);
    expect(snapshot.lastAppliedServerSequence).toBeNull();
    expect(snapshot).not.toHaveProperty('authoring');
  });

  it('ends a crystal run in a snapshot without an authoritative commit', () => {
    const snapshot = RunSnapshotSchema.parse({
      ...validTerminalSnapshot(crystalOutcome()),
      authoring: 'crystal',
      lastAppliedServerSequence: 12,
    });
    expect(snapshot.outcome?.code).toBe('CRYSTAL_APPLIED');
    expect(snapshot.authoritativeCommit).toBeNull();
  });
});

describe('start policy authoring options', () => {
  const policy = {
    schemaVersion: 1 as const,
    policyVersion: 1,
    policyHash: stateHash,
    policyDefaultsHash: stateHash,
    budget: {
      wallClockMs: 60_000,
      providerAttempts: 4,
      generatedCandidates: 3,
      outputBytes: 10_000_000,
    },
    autonomyOptions: ['DRAFT' as const],
    latencyOptions: ['INTERACTIVE' as const],
    diversityOptions: ['NONE' as const],
    explanationOptions: ['BASIC' as const],
    maxEvidenceCount: 8,
  };

  it('keeps a policy published before crystal authoring valid without the field', () => {
    expect(RunStartPolicySchema.parse(policy)).not.toHaveProperty(
      'authoringOptions',
    );
  });

  it('publishes crystal authoring only as a named option', () => {
    expect(
      RunStartPolicySchema.parse({
        ...policy,
        authoringOptions: ['candidate', 'crystal'],
      }).authoringOptions,
    ).toEqual(['candidate', 'crystal']);
    expect(() =>
      RunStartPolicySchema.parse({ ...policy, authoringOptions: [] }),
    ).toThrow();
    expect(() =>
      RunStartPolicySchema.parse({ ...policy, authoringOptions: ['figma'] }),
    ).toThrow();
  });
});
