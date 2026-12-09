import { describe, expect, it } from 'vitest';
import {
  createCandidateResourceManifest,
  type CandidateResourceDigestV1,
} from '@repo/engine/serialization';
import { sha256Bytes } from '@repo/shared';
import {
  AtomicError,
  WorkspaceRevisionConflictError,
  atomicWithPreparedCandidateResources,
} from '../../src';
import {
  adoptPreparedCandidateResourceBody,
  createPreparedCandidateResourceBundle,
  createPreparedCandidateResourceStore,
  disposePreparedCandidateResourceStore,
} from '../../src/operations/candidate/preparedCandidateResourceStore';
import { WorkspaceTesting } from '../../src/testing';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe('prepared candidate document revision CAS', () => {
  it('rejects a queued stale Keep before staging resources or running its body', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `prepared-cas-${crypto.randomUUID()}`,
    });
    const blocker = deferred();
    const bytes = new Uint8Array([0, 1, 0, 0, 7]);
    const digest = `sha256:${sha256Bytes(bytes)}` as CandidateResourceDigestV1;
    const descriptor = {
      digest,
      byteLength: bytes.byteLength,
      mediaType: 'font/ttf',
    } as const;
    const manifest = createCandidateResourceManifest({
      schemaVersion: 1,
      blobs: [descriptor],
      fonts: [
        {
          id: 'inter-400-normal',
          family: 'Inter',
          weight: 400,
          style: 'normal',
          axes: { wght: 400 },
          blobDigest: digest,
        },
      ],
      images: [],
      tokenSets: [],
      tokenSetOrder: [],
      tokenSetStatuses: {},
      themes: [],
      themeGroups: [],
      activeThemes: [],
    });
    const store = createPreparedCandidateResourceStore();
    adoptPreparedCandidateResourceBody(store, descriptor, {
      digest,
      buffer: bytes.buffer,
    });
    const resources = createPreparedCandidateResourceBundle({
      manifest,
      store,
    });

    try {
      const occupied = doc.atomic('Occupy queue', () => blocker.promise);
      const expectedRevision = doc.getRevision();
      const mutation = doc.atomic('Intervening edit', () => {
        doc.renamePage(doc.getPages()[0]!.id, 'changed-before-keep');
      });
      let bodyCalls = 0;
      const keep = atomicWithPreparedCandidateResources(
        doc,
        'Apply draft candidate',
        expectedRevision,
        resources,
        () => {
          bodyCalls += 1;
        },
      );

      blocker.resolve();
      await occupied;
      await mutation;
      const error = await keep.catch((cause) => cause as AtomicError);

      expect(error).toBeInstanceOf(AtomicError);
      if (!(error instanceof AtomicError))
        throw new Error('expected AtomicError');
      expect(error.cause).toBeInstanceOf(WorkspaceRevisionConflictError);
      expect(error.cause).toMatchObject({
        expectedRevision,
        actualRevision: doc.getRevision(),
      });
      expect(bodyCalls).toBe(0);
      expect(doc.getFont('inter-400-normal')).toBeNull();
      expect(doc.undo.undoStackLength).toBe(1);
    } finally {
      disposePreparedCandidateResourceStore(store);
      await doc.destroy();
    }
  });
});
