import { expect, it } from 'vitest';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { WorkspaceTesting } from '../../src/testing';
import {
  decodeCompactWorkspaceCapture,
  encodeCompactWorkspaceCapture,
} from '../../src/compact/compactWorkspaceSnapshot';
import { migrateDocument } from '../../src/migrations/migrateDocument';
import { WORKSPACE_COMPACT_MIGRATIONS } from '../../src/migrations/registry';

const readVersion = (bytes: Uint8Array): number =>
  Number(
    decodeSnapshot(decodeCompactWorkspaceCapture(bytes).committed).get(
      'meta',
      'meta',
      'storeVersion',
    ),
  );

async function captureAt(version: number) {
  const doc = await WorkspaceTesting.openCompact({
    workspaceId: 'compact-migration',
  });
  const capture = decodeCompactWorkspaceCapture(doc.captureSnapshot().update);
  await doc.destroy();
  const state = decodeSnapshot(capture.committed);
  state.mergeSet(state.record('meta', 'meta'), 'storeVersion', version, {
    seq: state.headSeq,
    op: 0,
  });
  state.settle(state.headSeq);
  return { ...capture, committed: encodeSnapshot(state) };
}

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

it('chains compact captures through the registered steps without discarding pending work or resource bytes', async () => {
  const capture = await captureAt(4);
  const source = encodeCompactWorkspaceCapture({ ...capture, pending });
  const result = migrateDocument(
    source,
    {
      ...WORKSPACE_COMPACT_MIGRATIONS,
      minimumVersion: 4,
      steps: [
        {
          id: 'capture-to-5',
          fromVersion: 4,
          toVersion: 5,
          migrate(bytes: Uint8Array) {
            const current = decodeCompactWorkspaceCapture(bytes);
            const state = decodeSnapshot(current.committed);
            state.mergeSet(state.record('meta', 'meta'), 'storeVersion', 5, {
              seq: state.headSeq,
              op: 1,
            });
            return encodeCompactWorkspaceCapture({
              ...current,
              committed: encodeSnapshot(state),
            });
          },
        },
        ...WORKSPACE_COMPACT_MIGRATIONS.steps,
      ],
    },
    { readVersion },
  );
  expect(result.appliedMigrationIds).toEqual([
    'capture-to-5',
    'compact-006-programs',
    'compact-007-prototype',
  ]);
  expect(readVersion(result.bytes)).toBe(7);
  const upgraded = decodeCompactWorkspaceCapture(result.bytes);
  expect(upgraded.pending).toEqual(pending);
  expect(upgraded.resources).toEqual(capture.resources);
  expect(readVersion(source)).toBe(4);
});

it('upgrades a schema-5 capture with the programs and prototype steps and leaves a current one alone', async () => {
  const source = encodeCompactWorkspaceCapture({
    ...(await captureAt(5)),
    pending,
  });
  const result = migrateDocument(source, WORKSPACE_COMPACT_MIGRATIONS, {
    readVersion,
  });
  expect(result.appliedMigrationIds).toEqual([
    'compact-006-programs',
    'compact-007-prototype',
  ]);
  expect(readVersion(result.bytes)).toBe(7);
  expect(decodeCompactWorkspaceCapture(result.bytes).pending).toEqual(pending);
  const again = migrateDocument(result.bytes, WORKSPACE_COMPACT_MIGRATIONS, {
    readVersion,
  });
  expect(again.appliedMigrationIds).toEqual([]);
  expect(again.bytes).toBe(result.bytes);
});
