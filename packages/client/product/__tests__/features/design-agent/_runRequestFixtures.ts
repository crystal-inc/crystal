// A complete, valid start-request snapshot and the server start policy it is
// assembled against, shared by the run-request tests.
import type { RunStartPolicyV1 } from '@repo/api-contracts';
import type { DesignRunRequestSnapshotV1 } from '../../../src/features/design-agent/runtime/runRequest';

const digest = (hex: string): string => `sha256:${hex.repeat(64)}`;

export function startPolicy(
  override: Partial<RunStartPolicyV1> = {},
): RunStartPolicyV1 {
  return {
    schemaVersion: 1,
    policyVersion: 4,
    policyHash: digest('b'),
    policyDefaultsHash: digest('c'),
    budget: {
      wallClockMs: 60_000,
      providerAttempts: 3,
      generatedCandidates: 2,
      outputBytes: 1_000_000,
    },
    autonomyOptions: ['SUGGEST', 'DRAFT'],
    latencyOptions: ['INTERACTIVE', 'BALANCED', 'QUALITY'],
    diversityOptions: ['NONE', 'LOW', 'MEDIUM', 'HIGH'],
    explanationOptions: ['BASIC', 'EXPANDED', 'DIAGNOSTIC'],
    maxEvidenceCount: 4,
    ...override,
  };
}

export function requestSnapshot(): DesignRunRequestSnapshotV1 {
  return {
    requestId: 'request-1',
    workspaceId: 'workspace-1',
    projectId: 'project-1',
    documentId: 'document-1',
    destination: { kind: 'EXISTING_ARTBOARD', artboardId: 'page-1' },
    authoritativeHead: { serverSequence: 12, stateHash: digest('a') },
    requestedScope: { mode: 'GREENFIELD', entityIds: ['node-1'] },
    selectedEntityIds: ['node-1'],
    gestureInputs: [
      {
        gestureId: 'gesture-1',
        kind: 'POINT',
        points: [{ x: 10, y: 20 }],
        entityIds: ['node-1'],
      },
    ],
    attachments: [],
    references: [],
    protectedEntityIds: ['locked-1'],
    explicitConstraints: [
      { constraintId: 'constraint-1', text: 'Keep it clear', strength: 'MUST' },
    ],
    autonomy: 'DRAFT',
    latencyPriority: 'BALANCED',
    requestedDiversity: 'MEDIUM',
    explanationDepth: 'EXPANDED',
    startPolicy: startPolicy(),
    clientCapabilities: {
      checkpointSchemaVersions: [1],
      maxCheckpointBytes: 10_000_000,
      supportsAtomicProjection: true,
    },
  };
}
