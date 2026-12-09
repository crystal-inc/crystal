import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { programsYjsV6 } from '../../src/migrations/yjs/006_programs';
import { programsCompactV6 } from '../../src/migrations/compact/006_programs';
import {
  decodeCompactWorkspaceCapture,
  encodeCompactWorkspaceCapture,
} from '../../src/compact/compactWorkspaceSnapshot';
import { WorkspaceTesting } from '../../src/testing';

const fixture = new Uint8Array(
  readFileSync(
    new URL(
      '../../../../testing/compatibility/releases/1.0.0/workspace/schema-5.yjs',
      import.meta.url,
    ),
  ),
);

function yjsVersion(bytes: Uint8Array): unknown {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    return doc.getMap('meta').get('storeVersion');
  } finally {
    doc.destroy();
  }
}

function withYjsVersion(version: unknown): Uint8Array {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, fixture);
    doc.getMap('meta').set('storeVersion', version);
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

it('declares the adjacent 5 → 6 transition under stable ids', () => {
  expect(programsYjsV6).toMatchObject({
    id: 'yjs-006-programs',
    fromVersion: 5,
    toVersion: 6,
  });
  expect(programsCompactV6).toMatchObject({
    id: 'compact-006-programs',
    fromVersion: 5,
    toVersion: 6,
  });
});

it('Yjs: is pure and idempotent', () => {
  const before = fixture.slice();
  const once = programsYjsV6.migrate(fixture);
  expect(fixture).toEqual(before);
  expect(yjsVersion(once)).toBe(6);
  expect(programsYjsV6.migrate(once)).toBe(once);
});

it('rejects older, newer, string and absent Yjs schema markers', () => {
  for (const version of [4, 7, '5', undefined]) {
    expect
      .soft(
        () => programsYjsV6.migrate(withYjsVersion(version)),
        `Yjs schema ${String(version)}`,
      )
      .toThrow('Expected workspace schema 5');
  }
});

async function compactSources() {
  const doc = await WorkspaceTesting.openCompact({
    workspaceId: `programs-step-${crypto.randomUUID()}`,
  });
  const capture = decodeCompactWorkspaceCapture(doc.captureSnapshot().update);
  const pageId = doc.getPages()[0]!.id;
  await doc.destroy();
  return (version: number) => {
    const state = decodeSnapshot(capture.committed);
    state.mergeSet(state.record('meta', 'meta'), 'storeVersion', version, {
      seq: state.headSeq,
      op: 0,
    });
    state.settle(state.headSeq);
    const pending = [
      {
        opId: 'retained-pending',
        baseSeq: state.headSeq,
        ops: [
          {
            op: 'set' as const,
            kind: 'page' as const,
            id: pageId,
            key: 'sys:name',
            value: 'Pending name',
          },
        ],
      },
    ];
    return encodeCompactWorkspaceCapture({
      ...capture,
      committed: encodeSnapshot(state),
      pending,
    });
  };
}

it('migrates only Compact schema 5 and preserves the exact head, pending work and resources', async () => {
  const sourceAtVersion = await compactSources();
  for (const version of [4, 7]) {
    expect
      .soft(
        () => programsCompactV6.migrate(sourceAtVersion(version)),
        `Compact schema ${version}`,
      )
      .toThrow('Expected workspace schema 5');
  }

  const source = sourceAtVersion(5);
  const before = source.slice();
  const output = programsCompactV6.migrate(source);
  expect(source).toEqual(before);
  const input = decodeCompactWorkspaceCapture(source);
  const migrated = decodeCompactWorkspaceCapture(output);
  expect(migrated.pending).toEqual(input.pending);
  expect(migrated.resources).toEqual(input.resources);
  const expected = decodeSnapshot(input.committed);
  expected.mergeSet(expected.record('meta', 'meta'), 'storeVersion', 6, {
    seq: expected.headSeq,
    op: 0,
  });
  expected.settle(expected.headSeq);
  expect(migrated.committed).toEqual(encodeSnapshot(expected));
  const state = decodeSnapshot(migrated.committed);
  expect(state.headSeq).toBe(decodeSnapshot(input.committed).headSeq);
  expect(state.get('meta', 'meta', 'storeVersion')).toBe(6);
  expect(programsCompactV6.migrate(output)).toBe(output);
});
