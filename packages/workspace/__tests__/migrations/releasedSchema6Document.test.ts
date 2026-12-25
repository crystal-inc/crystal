import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { decodeSnapshot } from '@repo/document-ops';
import {
  DEFAULT_PROTOTYPE_TRANSITION,
  type PrototypeComponent,
} from '@repo/engine/nodes';
import { migrateDocument } from '../../src/migrations/migrateDocument';
import {
  WORKSPACE_COMPACT_MIGRATIONS,
  WORKSPACE_YJS_MIGRATIONS,
} from '../../src/migrations/registry';
import { decodeCompactWorkspaceCapture } from '../../src/compact/compactWorkspaceSnapshot';
import { WorkspaceDoc } from '../../src';

// Documents written by stable Crystal 1.0.8, the released schema-6 client
// (see the record beside each capture).
const DIR = new URL(
  '../../../../testing/compatibility/releases/1.0.8/workspace/',
  import.meta.url,
);
const capture = (bytes: string, record: string) => ({
  bytes: new Uint8Array(readFileSync(new URL(bytes, DIR))),
  record: JSON.parse(readFileSync(new URL(record, DIR), 'utf8')) as {
    workspaceId: string;
    sha256: string;
  },
});
const yjs = capture('schema-6.yjs', 'schema-6.json');
const compact = capture('schema-6.compact', 'schema-6-compact.json');

function readYjs<T>(bytes: Uint8Array, read: (doc: Y.Doc) => T): T {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    return read(doc);
  } finally {
    doc.destroy();
  }
}
const yjsVersion = (bytes: Uint8Array) =>
  readYjs(bytes, (doc) => Number(doc.getMap('meta').get('storeVersion')));
const compactVersion = (bytes: Uint8Array) =>
  Number(
    decodeSnapshot(decodeCompactWorkspaceCapture(bytes).committed).get(
      'meta',
      'meta',
      'storeVersion',
    ),
  );

const toDetail: PrototypeComponent = {
  interactions: [
    {
      id: 'i1',
      trigger: { kind: 'click' },
      action: {
        kind: 'navigate',
        frameId: 'detail',
        transition: DEFAULT_PROTOTYPE_TRANSITION,
      },
    },
  ],
};

describe('the document stable 1.0.8 wrote', () => {
  it.each([
    [
      'yjs',
      yjs,
      WORKSPACE_YJS_MIGRATIONS,
      yjsVersion,
      'yjs-007-prototype',
    ] as const,
    [
      'compact',
      compact,
      WORKSPACE_COMPACT_MIGRATIONS,
      compactVersion,
      'compact-007-prototype',
    ] as const,
  ])(
    '%s: is the recorded capture and takes only the prototype step',
    (_format, { bytes, record }, registry, readVersion, step) => {
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(
        record.sha256,
      );
      const before = bytes.slice();
      const result = migrateDocument(bytes, registry, { readVersion });
      expect(result).toMatchObject({ fromVersion: 6, toVersion: 7 });
      expect(result.appliedMigrationIds).toEqual([step]);
      expect(bytes).toEqual(before);
    },
  );

  it('yjs: nothing but the version changes', () => {
    const { bytes } = migrateDocument(yjs.bytes, WORKSPACE_YJS_MIGRATIONS, {
      readVersion: yjsVersion,
    });
    const roots = readYjs(yjs.bytes, (doc) => [...doc.share.keys()].sort());
    const content = (source: Uint8Array) =>
      readYjs(source, (doc) => ({
        roots: [...doc.share.keys()].sort(),
        ...Object.fromEntries(
          roots.map((root) => [root, doc.getMap(root).toJSON()]),
        ),
      }));
    const original = content(yjs.bytes) as { meta?: object };
    expect(content(bytes)).toEqual({
      ...original,
      meta: { ...original.meta, storeVersion: 7 },
    });
  });

  it.each([
    ['yjs', yjs],
    ['compact', compact],
  ] as const)(
    '%s: opens with its content and takes a prototype',
    async (_format, { bytes, record }) => {
      const doc = await WorkspaceDoc.createEphemeralFromSnapshot({
        workspaceId: record.workspaceId,
        update: bytes,
        revision: 'released-schema-6-fixture',
      });
      try {
        const page = doc.getPages()[0]!;
        const graph = page.sceneGraph;
        expect(page.name).toBe('Retained page');
        expect(doc.getFonts().map((font) => font.id)).toEqual([
          'synthetic-font',
        ]);
        expect(doc.programs.list().map((program) => program.id)).toEqual([
          'grain',
        ]);
        expect([...graph.getAllNodes().keys()].sort()).toEqual([
          'button',
          'chip',
          'detail',
          'home',
          'set',
          'variant',
        ]);
        expect(
          graph.getNode('chip')!.components.instanceOverrides!.properties,
        ).toMatchObject([{ value: { value: 'Buy chip' } }]);
        graph.updateComponent('button', 'prototype', toDetail);
        expect(graph.getNode('button')!.components.prototype).toEqual(toDetail);
      } finally {
        await doc.destroy();
      }
    },
  );

  it('merges an edit made offline in 1.0.8 beside a prototype added since', async () => {
    const offline = new Y.Doc();
    Y.applyUpdate(offline, yjs.bytes);
    const doc = await WorkspaceDoc.createEphemeralFromSnapshot({
      workspaceId: yjs.record.workspaceId,
      update: yjs.bytes,
      revision: 'released-schema-6-fixture',
    });
    try {
      const page = doc.getPages()[0]!;
      page.sceneGraph.updateComponent('button', 'prototype', toDetail);
      const nodes = offline
        .getMap<Y.Map<unknown>>('pages')
        .get(page.id)!
        .get('nodes') as Y.Map<Y.Map<unknown>>;
      nodes.get('button')!.set('sys:name', 'Renamed offline');
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(offline));
      const button = page.sceneGraph.getNode('button')!;
      expect(button.name).toBe('Renamed offline');
      expect(button.components.prototype).toEqual(toDetail);
      expect(doc.ydoc.getMap('meta').get('storeVersion')).toBe(7);
    } finally {
      offline.destroy();
      await doc.destroy();
    }
  });
});
