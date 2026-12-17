import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { decodeSnapshot, encodeSnapshot } from '@repo/document-ops';
import { programsYjsV6 } from '../../src/migrations/yjs/006_programs';
import { prototypeYjsV7 } from '../../src/migrations/yjs/007_prototype';
import { prototypeCompactV7 } from '../../src/migrations/compact/007_prototype';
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

it('declares the adjacent 6 → 7 transition under stable ids', () => {
  expect(prototypeYjsV7).toMatchObject({
    id: 'yjs-007-prototype',
    fromVersion: 6,
    toVersion: 7,
  });
  expect(prototypeCompactV7).toMatchObject({
    id: 'compact-007-prototype',
    fromVersion: 6,
    toVersion: 7,
  });
});

it('Yjs: changes only the version, is pure and idempotent', () => {
  const source = programsYjsV6.migrate(fixture);
  const before = source.slice();
  const once = prototypeYjsV7.migrate(source);
  expect(source).toEqual(before);
  expect(yjsVersion(once)).toBe(7);
  const read = (bytes: Uint8Array) => {
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, bytes);
      return Object.fromEntries(
        ['meta', 'pages', 'tokenSets', 'tokens', 'themes', 'programs'].map(
          (root) => [root, doc.getMap(root).toJSON()],
        ),
      );
    } finally {
      doc.destroy();
    }
  };
  expect(read(once)).toEqual({
    ...read(source),
    meta: { ...read(source).meta, storeVersion: 7 },
  });
  expect(prototypeYjsV7.migrate(once)).toBe(once);
});

it.each([5, 8, '6', undefined])(
  'Yjs: refuses a source at schema %s rather than guessing',
  (version) => {
    expect(() => prototypeYjsV7.migrate(withYjsVersion(version))).toThrow(
      'Expected workspace schema 6',
    );
  },
);

async function compactSource(version: number) {
  const doc = await WorkspaceTesting.openCompact({
    workspaceId: `programs-step-${crypto.randomUUID()}`,
  });
  const capture = decodeCompactWorkspaceCapture(doc.captureSnapshot().update);
  const pageId = doc.getPages()[0]!.id;
  await doc.destroy();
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
}

it('Compact: changes only the version cell, keeping head, pending work and resources', async () => {
  const source = await compactSource(6);
  const before = source.slice();
  const output = prototypeCompactV7.migrate(source);
  expect(source).toEqual(before);
  const input = decodeCompactWorkspaceCapture(source);
  const migrated = decodeCompactWorkspaceCapture(output);
  expect(migrated.pending).toEqual(input.pending);
  expect(migrated.resources).toEqual(input.resources);
  const expected = decodeSnapshot(input.committed);
  expected.mergeSet(expected.record('meta', 'meta'), 'storeVersion', 7, {
    seq: expected.headSeq,
    op: 0,
  });
  expected.settle(expected.headSeq);
  expect(migrated.committed).toEqual(encodeSnapshot(expected));
  const state = decodeSnapshot(migrated.committed);
  expect(state.headSeq).toBe(decodeSnapshot(input.committed).headSeq);
  expect(state.get('meta', 'meta', 'storeVersion')).toBe(7);
  expect(prototypeCompactV7.migrate(output)).toBe(output);
});

it.each([5, 8])(
  'Compact: refuses a source at schema %s rather than guessing',
  async (version) => {
    const source = await compactSource(version);
    expect(() => prototypeCompactV7.migrate(source)).toThrow(
      'Expected workspace schema 6',
    );
  },
);
