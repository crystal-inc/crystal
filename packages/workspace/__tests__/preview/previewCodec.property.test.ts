import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  WorkspacePreviewCodecError,
  decodeWorkspacePreviewManifest,
  encodeWorkspacePreviewManifest,
  type WorkspacePreviewManifest,
} from '../../src/preview';
import type { WorkspaceId } from '../../src/catalog';

const workspaceId = (value: string) => value as WorkspaceId;
const nonEmptyText = fc.string({ minLength: 1, maxLength: 40 });
const timestamp = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER - 1_000 });
const nullableText = fc.option(nonEmptyText, { nil: null });
const nullableTimestamp = fc.option(timestamp, { nil: null });

const manifestArbitrary: fc.Arbitrary<WorkspacePreviewManifest> = fc
  .record({
    workspaceId: nonEmptyText.map(workspaceId),
    preset: fc.constant('workspace-card-v1' as const),
    rendererVersion: nonEmptyText,
    width: fc.integer({ min: 1, max: 4_096 }),
    height: fc.integer({ min: 1, max: 4_096 }),
    targetRevision: nullableText,
    renderedRevision: nullableText,
    firstPageId: nullableText,
    reference: nullableText,
    status: fc.constantFrom(
      'fresh' as const,
      'stale' as const,
      'generating' as const,
      'failed' as const,
    ),
    generatedAt: nullableTimestamp,
    lastFailureAt: nullableTimestamp,
  })
  .chain((manifest) =>
    fc.option(
      fc.record({
        id: nonEmptyText,
        workspaceId: fc.constant(manifest.workspaceId),
        sourceRevision: nonEmptyText,
        firstPageId: nullableText,
        expiresAt: timestamp,
      }),
      { nil: null },
    ).map((lease) => ({ ...manifest, lease })),
  );

describe('WorkspacePreviewManifest codec', () => {
  it('round-trips canonical manifests', () => {
    fc.assert(
      fc.property(manifestArbitrary, (manifest) => {
        expect(
          decodeWorkspacePreviewManifest(encodeWorkspacePreviewManifest(manifest)),
        ).toEqual(manifest);
      }),
    );
  });

  it.each([
    ['zero width', { width: 0 }],
    ['fractional height', { height: 1.5 }],
    ['negative generated timestamp', { generatedAt: -1 }],
    ['infinite failure timestamp', { lastFailureAt: Number.POSITIVE_INFINITY }],
    ['unknown status', { status: 'pending' }],
    [
      'malformed lease',
      { lease: { id: '', workspaceId: 'workspace', sourceRevision: 'r', firstPageId: null, expiresAt: 1 } },
    ],
  ])('rejects %s', (_label, mutation) => {
    const manifest = encodeWorkspacePreviewManifest({
      workspaceId: workspaceId('workspace'),
      preset: 'workspace-card-v1',
      rendererVersion: '1',
      width: 960,
      height: 600,
      targetRevision: 'revision',
      renderedRevision: null,
      firstPageId: null,
      reference: null,
      status: 'stale',
      generatedAt: null,
      lastFailureAt: null,
      lease: null,
    });

    expect(() =>
      decodeWorkspacePreviewManifest({ ...manifest, ...mutation }),
    ).toThrow(WorkspacePreviewCodecError);
  });
});
