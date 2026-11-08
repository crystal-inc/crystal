import { expect, it } from 'vitest';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { WorkspaceTesting } from '../../src/testing';
import {
  decodeCompactWorkspaceCapture,
  encodeCompactWorkspaceCapture,
} from '../../src/compact/compactWorkspaceSnapshot';
import { migrateDocument } from '../../src/migrations/migrateDocument';
import { WORKSPACE_COMPACT_MIGRATIONS } from '../../src/migrations/registry';

it('chains compact captures without discarding pending work or resource bytes', async () => {
  const doc = await WorkspaceTesting.openCompact({
    workspaceId: 'compact-migration',
  });
  const capture = decodeCompactWorkspaceCapture(doc.captureSnapshot().update);
  await doc.destroy();
  const pending = [
    {
      opId: 'retained-operation',
      baseSeq: 0,
      ops: [
        {
          op: 'set' as const,
          kind: 'meta' as const,
          id: 'meta',
          key: 'sys:name',
          value: 'Pending',
        },
      ],
    },
  ];
  const source = encodeCompactWorkspaceCapture({ ...capture, pending });
  const readVersion = (bytes: Uint8Array): number =>
    Number(
      decodeSnapshot(decodeCompactWorkspaceCapture(bytes).committed).get(
        'meta',
        'meta',
        'storeVersion',
      ),
    );
  const result = migrateDocument(
    source,
    {
      ...WORKSPACE_COMPACT_MIGRATIONS,
      currentVersion: 7,
      steps: [5, 6].map((fromVersion) => ({
        id: `capture-to-${fromVersion + 1}`,
        fromVersion,
        toVersion: fromVersion + 1,
        migrate(bytes: Uint8Array) {
          const current = decodeCompactWorkspaceCapture(bytes);
          const state = decodeSnapshot(current.committed);
          state.mergeSet(
            state.record('meta', 'meta'),
            'storeVersion',
            fromVersion + 1,
            { seq: state.headSeq + 1, op: 0 },
          );
          return encodeCompactWorkspaceCapture({
            ...current,
            committed: encodeSnapshot(state),
          });
        },
      })),
    },
    { readVersion },
  );
  expect(readVersion(result.bytes)).toBe(7);
  const upgraded = decodeCompactWorkspaceCapture(result.bytes);
  expect(upgraded.pending).toEqual(pending);
  expect(upgraded.resources).toEqual(capture.resources);
  expect(readVersion(source)).toBe(5);
});
