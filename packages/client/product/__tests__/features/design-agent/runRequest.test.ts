import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  DesignRunRequestError,
  buildRunRequest,
  type DesignRunRequestSnapshotV1,
} from '../../../src/features/design-agent/runRequest';

const digest = (hex: string): string => `sha256:${hex.repeat(64)}`;

function snapshot(): DesignRunRequestSnapshotV1 {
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
    budget: {
      wallClockMs: 60_000,
      providerAttempts: 3,
      generatedCandidates: 2,
      outputBytes: 1_000_000,
    },
    clientCapabilities: {
      checkpointSchemaVersions: [1],
      maxCheckpointBytes: 10_000_000,
      supportsAtomicProjection: true,
    },
  };
}

describe('buildRunRequest', () => {
  it('preserves canonical head, destination, selection, gestures, and user controls', () => {
    expect(buildRunRequest(snapshot(), 'Design a billing screen')).toEqual({
      schemaVersion: 1,
      requestId: 'request-1',
      workspaceId: 'workspace-1',
      projectId: 'project-1',
      documentId: 'document-1',
      destination: { kind: 'EXISTING_ARTBOARD', artboardId: 'page-1' },
      observedDocumentHead: { serverSequence: 12, stateHash: digest('a') },
      requestedScope: { mode: 'GREENFIELD', entityIds: ['node-1'] },
      userText: 'Design a billing screen',
      selectedEntityIds: ['node-1'],
      gestureInputs: snapshot().gestureInputs,
      attachments: [],
      references: [],
      protectedEntityIds: ['locked-1'],
      explicitConstraints: snapshot().explicitConstraints,
      autonomy: 'DRAFT',
      latencyPriority: 'BALANCED',
      requestedDiversity: 'MEDIUM',
      explanationDepth: 'EXPANDED',
      budget: snapshot().budget,
      clientCapabilities: snapshot().clientCapabilities,
    });
  });

  it('refuses to invent a canonical head from local state', () => {
    expect(() =>
      buildRunRequest({ ...snapshot(), authoritativeHead: null }, 'Design it'),
    ).toThrow(DesignRunRequestError);
  });

  it.prop([fc.string({ minLength: 1, maxLength: 100 })])(
    'never includes actor, authority, model, or provider fields',
    (userText) => {
      const request = buildRunRequest(snapshot(), userText);
      expect(request).not.toHaveProperty('actor');
      expect(request).not.toHaveProperty('actorId');
      expect(request).not.toHaveProperty('authority');
      expect(request).not.toHaveProperty('model');
      expect(request).not.toHaveProperty('provider');
    },
  );
});
