import { expect, it } from 'vitest';
import { canonicalSnapshotFrameSchema } from '@/features/e2e-fixtures/canonicalSnapshotFrame';
const head = {
  documentId: 'workspace',
  generation: 1,
  currentServerSeq: 2,
  stateHash: `sha256:${'a'.repeat(64)}`,
};
it('accepts main’s diff hello without requesting an expensive snapshot digest', () => {
  expect(
    canonicalSnapshotFrameSchema.parse({
      ...head,
      kind: 'accepted',
      sync: 'AAA=',
    }),
  ).toMatchObject({ kind: 'accepted', sync: 'AAA=' });
});
it('still requires exact snapshot digests for full snapshots and pointers', () => {
  for (const kind of ['needsFullSnapshot', 'snapshotPointer']) {
    expect(() =>
      canonicalSnapshotFrameSchema.parse({
        ...head,
        kind,
        snapshot: 'AAA=',
        url: '/snapshot',
      }),
    ).toThrow();
    expect(
      canonicalSnapshotFrameSchema.parse({
        ...head,
        kind,
        snapshot: 'AAA=',
        url: '/snapshot',
        snapshotUpdateDigest: `sha256:${'b'.repeat(64)}`,
      }).snapshotUpdateDigest,
    ).toBe(`sha256:${'b'.repeat(64)}`);
  }
  expect(() =>
    canonicalSnapshotFrameSchema.parse({
      ...head,
      kind: 'accepted',
      sync: 'AAA=',
      snapshotUpdateDigest: 'wrong',
    }),
  ).toThrow();
});
