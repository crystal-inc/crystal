import { it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  WorkspacePreviewCodecError,
  decodeWorkspacePreviewManifest,
  parseWorkspacePreviewLease,
} from '../../../src/preview';
import {
  canonicalManifest,
  manifestArbitrary,
  workspaceId,
} from './_previewCodecArbitraries';

describe('WorkspacePreviewManifest codec', () => {
  it.prop([manifestArbitrary])(
    'accepts every canonical manifest unchanged',
    (manifest) => {
      expect(decodeWorkspacePreviewManifest(manifest)).toEqual(manifest);
    },
  );

  it.each([
    ['zero width', { width: 0 }],
    ['fractional height', { height: 1.5 }],
    ['negative generated timestamp', { generatedAt: -1 }],
    ['infinite failure timestamp', { lastFailureAt: Number.POSITIVE_INFINITY }],
    ['unknown status', { status: 'pending' }],
    [
      'malformed lease',
      {
        lease: {
          id: '',
          workspaceId: 'workspace',
          sourceRevision: 'r',
          firstPageId: null,
          expiresAt: 1,
        },
      },
    ],
    ['an unknown field', { extra: 1 }],
  ])('rejects %s', (_label, mutation) => {
    expect(() =>
      decodeWorkspacePreviewManifest({ ...canonicalManifest(), ...mutation }),
    ).toThrow(WorkspacePreviewCodecError);
  });
});

describe('parseWorkspacePreviewLease', () => {
  const lease = {
    id: 'lease-1',
    workspaceId: workspaceId('workspace'),
    sourceRevision: 'revision',
    firstPageId: 'page-1',
    expiresAt: 10,
  };

  it('accepts a lease on its own', () => {
    expect(parseWorkspacePreviewLease(lease, workspaceId('workspace'))).toEqual(
      lease,
    );
  });

  it.each([
    ['a foreign workspace', workspaceId('other')],
    ['an empty workspace id', workspaceId('')],
  ])('rejects a lease claimed by %s', (_label, claimed) => {
    expect(() => parseWorkspacePreviewLease(lease, claimed)).toThrow(
      WorkspacePreviewCodecError,
    );
  });

  it('rejects an absent lease rather than returning null', () => {
    expect(() =>
      parseWorkspacePreviewLease(null, workspaceId('workspace')),
    ).toThrow(WorkspacePreviewCodecError);
  });
});
