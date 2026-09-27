import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import type { RequestEvidenceRefV1 } from '@repo/api-contracts';
import {
  DesignRunRequestError,
  buildRunRequest,
} from '../../../src/features/design-agent/runtime/runRequest';
import { requestSnapshot, startPolicy } from './_runRequestFixtures';

const digest = (hex: string): string => `sha256:${hex.repeat(64)}`;

function evidence(
  scope: Readonly<{
    requestId: string;
    workspaceId: string;
    documentId: string;
  }>,
): RequestEvidenceRefV1 {
  return {
    schemaVersion: 1,
    evidenceId: 'evidence-1',
    ownerScope: scope,
    sha256: digest('d'),
    mediaType: 'image/png',
    byteLength: 12,
    displayName: 'reference.png',
    intendedUse: { kind: 'DIRECTION' },
    policyBinding: { policyVersion: 4, policyHash: digest('b') },
    artifact: {
      artifactId: 'artifact-evidence-1',
      artifactVersion: 1,
      contentHash: digest('d'),
    },
  };
}

describe('buildRunRequest', () => {
  it('carries single-agent authoring and rejects multiple directions with it', () => {
    const single = buildRunRequest(
      {
        ...requestSnapshot(),
        authoringMode: 'SINGLE',
        requestedDiversity: 'NONE',
      },
      'Design a page',
    );
    expect(single.authoringMode).toBe('SINGLE');
    expect(() =>
      buildRunRequest(
        { ...requestSnapshot(), authoringMode: 'SINGLE' },
        'Design a page',
      ),
    ).toThrow();
  });

  it('binds explicit live application to the run request, with old requests staying review-only', () => {
    expect(
      buildRunRequest(
        {
          ...requestSnapshot(),
          applicationMode: 'LIVE',
          logicalPageId: 'page-1',
          requestedDiversity: 'NONE',
          destination: { kind: 'NEW_ARTBOARD', parentId: null },
        },
        'Design a page',
      ).applicationMode,
    ).toBe('LIVE');
    expect(
      buildRunRequest(requestSnapshot(), 'Design a page').applicationMode,
    ).toBeUndefined();
    expect(() =>
      buildRunRequest(
        { ...requestSnapshot(), applicationMode: 'LIVE' },
        'Design a page',
      ),
    ).toThrow();
  });
  it('preserves the observed logical page instead of deriving a first page', () => {
    expect(
      buildRunRequest(
        { ...requestSnapshot(), logicalPageId: 'page-two' },
        'Add a rectangle',
      ).logicalPageId,
    ).toBe('page-two');
    expect(
      buildRunRequest(requestSnapshot(), 'Add a rectangle'),
    ).not.toHaveProperty('logicalPageId');
  });

  it('preserves canonical head, destination, selection, gestures, and user controls', () => {
    expect(
      buildRunRequest(requestSnapshot(), 'Design a billing screen'),
    ).toEqual({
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
      gestureInputs: requestSnapshot().gestureInputs,
      attachments: [],
      references: [],
      protectedEntityIds: ['locked-1'],
      explicitConstraints: requestSnapshot().explicitConstraints,
      autonomy: 'DRAFT',
      latencyPriority: 'BALANCED',
      requestedDiversity: 'MEDIUM',
      explanationDepth: 'EXPANDED',
      budget: startPolicy().budget,
      clientCapabilities: requestSnapshot().clientCapabilities,
      policyDefaultsHash: digest('c'),
      authoring: 'candidate',
      ownedRootIds: [],
    });
  });

  it('refuses to invent a canonical head from local state', () => {
    expect(() =>
      buildRunRequest(
        { ...requestSnapshot(), authoritativeHead: null },
        'Design it',
      ),
    ).toThrow(DesignRunRequestError);
  });

  it('refuses to invent a budget or a policy digest when the server published none', () => {
    expect(() =>
      buildRunRequest({ ...requestSnapshot(), startPolicy: null }, 'Design it'),
    ).toThrowError(
      expect.objectContaining({ code: 'START_POLICY_UNAVAILABLE' }),
    );
  });

  it('takes the budget and the bound digest from the server policy alone', () => {
    const published = startPolicy({
      budget: {
        wallClockMs: 1_000,
        providerAttempts: 1,
        generatedCandidates: 1,
        outputBytes: 2_048,
      },
      policyDefaultsHash: digest('e'),
    });
    const request = buildRunRequest(
      { ...requestSnapshot(), startPolicy: published },
      'Design it',
    );

    expect(request.budget).toEqual(published.budget);
    expect(request.policyDefaultsHash).toBe(digest('e'));
  });

  it.each([
    ['autonomy', { autonomy: 'DELEGATED_SCOPED' as const }],
    ['latencyPriority', { latencyPriority: 'QUALITY' as const }],
    ['requestedDiversity', { requestedDiversity: 'HIGH' as const }],
    ['explanationDepth', { explanationDepth: 'DIAGNOSTIC' as const }],
  ])('refuses an unpublished %s option', (_field, override) => {
    expect(() =>
      buildRunRequest(
        {
          ...requestSnapshot(),
          ...override,
          startPolicy: startPolicy({
            autonomyOptions: ['SUGGEST'],
            latencyOptions: ['INTERACTIVE'],
            diversityOptions: ['NONE'],
            explanationOptions: ['BASIC'],
          }),
        },
        'Design it',
      ),
    ).toThrowError(
      expect.objectContaining({ code: 'POLICY_OPTION_NOT_PUBLISHED' }),
    );
  });

  it.each([
    ['another request', { requestId: 'request-2' }],
    ['another workspace', { workspaceId: 'workspace-2' }],
    ['another document', { documentId: 'document-2' }],
  ])('refuses evidence owned by %s', (_name, scopeOverride) => {
    const owner = {
      requestId: 'request-1',
      workspaceId: 'workspace-1',
      documentId: 'document-1',
      ...scopeOverride,
    };

    expect(() =>
      buildRunRequest(
        { ...requestSnapshot(), attachments: [evidence(owner)] },
        'Design it',
      ),
    ).toThrowError(
      expect.objectContaining({ code: 'EVIDENCE_OWNER_SCOPE_MISMATCH' }),
    );
  });

  it('refuses more evidence than the server policy permits', () => {
    const owner = {
      requestId: 'request-1',
      workspaceId: 'workspace-1',
      documentId: 'document-1',
    };

    expect(() =>
      buildRunRequest(
        {
          ...requestSnapshot(),
          attachments: [evidence(owner)],
          startPolicy: startPolicy({ maxEvidenceCount: 0 }),
        },
        'Design it',
      ),
    ).toThrowError(
      expect.objectContaining({ code: 'EVIDENCE_COUNT_EXCEEDS_POLICY' }),
    );
  });

  it.prop([fc.string({ minLength: 1, maxLength: 100 })])(
    'never includes actor, authority, model, or provider fields',
    (userText) => {
      const request = buildRunRequest(requestSnapshot(), userText);
      expect(request).not.toHaveProperty('actor');
      expect(request).not.toHaveProperty('actorId');
      expect(request).not.toHaveProperty('authority');
      expect(request).not.toHaveProperty('model');
      expect(request).not.toHaveProperty('provider');
    },
  );
});

it('carries the selected native model through the validated start request', () => {
  expect(
    buildRunRequest(
      { ...requestSnapshot(), requestedModel: 'gpt-5.6-luna' },
      'Create a page',
    ),
  ).toMatchObject({ requestedModel: 'gpt-5.6-luna' });
  expect(
    buildRunRequest(requestSnapshot(), 'Legacy request'),
  ).not.toHaveProperty('requestedModel');
});
