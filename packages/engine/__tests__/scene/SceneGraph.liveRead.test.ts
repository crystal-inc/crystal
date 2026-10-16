import * as Y from 'yjs';
import { uniformValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import {
  COMPONENT_PROPERTIES,
  EFFECTS,
  FILLS,
  STROKES,
  SYS_NAME,
  SYS_PARENT_ID,
  TEXT_DOC,
  TOKEN_THEME_OVERRIDES,
  TRANSFORM_X,
  VALUE_SOURCES,
} from '../../src/scene/keys';

function fixture() {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, Symbol('live-read'));
  const rect = createNode('rect');
  rect.id = 'rect';
  graph.addNode(rect);
  return { doc, nodes, graph };
}

describe('SceneGraph reads inside a transaction', () => {
  it('reuses unchanged components while reading every preceding write', () => {
    const { doc, nodes, graph } = fixture();
    try {
      graph.addNode({ ...createNode('frame'), id: 'parent' });
      const before = graph.getNode('rect')!;
      doc.transact(() => {
        expect(graph.getNode('rect')).toBe(before);
        const node = nodes.get('rect')!;
        for (const x of [10, 25, -4]) {
          node.set(TRANSFORM_X, x);
          const read = graph.getNode('rect')!;
          expect(read).toEqual(rebuildShadow(node));
          expect(read.components.appearance).toBe(before.components.appearance);
          expect(read.components.fills).toBe(before.components.fills);
          expect(read.components.transform.x).toBe(x);
        }
        node.set(SYS_NAME, 'renamed');
        node.set(SYS_PARENT_ID, 'parent');
        expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
        expect(graph.getAllNodes().get('rect')).toEqual(rebuildShadow(node));
        expect(graph.getNodeLive('rect')).toEqual(rebuildShadow(node));
      });
      expect(graph.getNode('rect')?.name).toBe('renamed');
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });

  it.each([FILLS, STROKES, EFFECTS])(
    'sees edits, insertion and deletion inside %s',
    (key) => {
      const { doc, nodes, graph } = fixture();
      try {
        const node = nodes.get('rect')!;
        const rows = new Y.Array<Y.Map<unknown>>();
        const row = new Y.Map<unknown>();
        row.set('id', 'item');
        row.set('weight', uniformValue(1));
        row.set('opacity', 1);
        rows.insert(0, [row]);
        node.set(key, rows);
        doc.transact(() => {
          // Row edits do not mark the owning node or array as changed.
          for (const opacity of [0.5, 0.25]) {
            row.set('opacity', opacity);
            expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
          }
          const extra = new Y.Map<unknown>();
          extra.set('id', 'extra');
          extra.set('weight', uniformValue(2));
          rows.insert(1, [extra]);
          expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
          rows.delete(0, 1);
          expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
          node.delete(key);
          expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
        });
      } finally {
        graph.destroy();
        doc.destroy();
      }
    },
  );

  it.each([VALUE_SOURCES, TOKEN_THEME_OVERRIDES, COMPONENT_PROPERTIES])(
    'sees nested %s changes',
    (key) => {
      const { doc, nodes, graph } = fixture();
      try {
        const node = nodes.get('rect')!;
        const values = new Y.Map<unknown>();
        values.set(
          'entry',
          key === VALUE_SOURCES ? { source: '{colors.first}' } : 'first',
        );
        node.set(key, values);
        doc.transact(() => {
          values.set(
            'entry',
            key === VALUE_SOURCES ? { source: '{colors.second}' } : 'second',
          );
          expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
          values.delete('entry');
          expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
        });
      } finally {
        graph.destroy();
        doc.destroy();
      }
    },
  );

  it('never reuses the old node after replacement, removal or a new insertion', () => {
    const { doc, nodes, graph } = fixture();
    try {
      doc.transact(() => {
        graph.removeNode('rect');
        expect(graph.getNode('rect')).toBeUndefined();
        const replacement = createNode('ellipse', { transform: { x: 90 } });
        replacement.id = 'rect';
        graph.addNode(replacement);
        expect(graph.getNode('rect')).toEqual(
          rebuildShadow(nodes.get('rect')!),
        );
        const added = createNode('frame');
        added.id = 'new';
        graph.addNode(added);
        expect(graph.getNode('new')).toEqual(rebuildShadow(nodes.get('new')!));
        expect([...graph.getAllNodes()]).toEqual(
          [...nodes].map(([id, node]) => [id, rebuildShadow(node)]),
        );
      });
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });

  it('keeps the live rich-text document and sees document replacement', () => {
    const { doc, nodes, graph } = fixture();
    try {
      const text = createNode('text');
      text.id = 'text';
      graph.addNode(text);
      const before = graph.getNode('text')!;
      const fragment = before.components.text!.doc;
      doc.transact(() => {
        const paragraph = new Y.XmlElement('paragraph');
        const content = new Y.XmlText();
        content.insert(0, 'live');
        paragraph.insert(0, [content]);
        fragment.insert(fragment.length, [paragraph]);
        expect(graph.getNode('text')?.components.text).toBe(
          before.components.text,
        );
        expect(
          graph.getNode('text')?.components.text?.doc.toString(),
        ).toContain('live');
        const replacement = new Y.XmlFragment();
        nodes.get('text')!.set(TEXT_DOC, replacement);
        expect(graph.getNode('text')?.components.text?.doc).toBe(replacement);
        expect(graph.getNode('text')).toEqual(
          rebuildShadow(nodes.get('text')!),
        );
      });
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });
});

it('keeps canonical read references until a transaction changes, then reads raw writes immediately', () => {
  const { doc, nodes, graph } = fixture();
  try {
    const parent = createNode('frame');
    parent.id = 'new-parent';
    graph.addNode(parent);
    const beforeNodes = graph.getAllNodes();
    const beforeRoots = graph.getRootIds();
    doc.transact(() => {
      expect(graph.getAllNodes()).toBe(beforeNodes);
      expect(graph.getRootIds()).toBe(beforeRoots);
      // Revision admission still declines an open transaction.
      expect(SceneGraph.readNativeRevision(graph)).toBeNull();
      nodes.get('rect')!.set(SYS_PARENT_ID, 'new-parent');
      nodes.get('rect')!.set(TRANSFORM_X, 42);
      expect(graph.getRootIds()).toEqual(['new-parent']);
      expect(graph.getChildIds('new-parent')).toEqual(['rect']);
      expect(graph.getAllNodes().get('rect')?.components.transform.x).toBe(42);
      expect(graph.getAllNodes()).not.toBe(beforeNodes);
    });
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('reads the pending hierarchy in an empty transaction opened before its preceding observer publishes', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  let armed = false;
  let observed: readonly string[] | undefined;
  nodes.observeDeep(() => {
    if (!armed) return;
    armed = false;
    doc.transact(() => {
      observed = graph.getRootIds();
    });
  });
  const graph = new SceneGraph(doc, nodes, Symbol('queued-empty-read'));
  try {
    const first = createNode('rect');
    first.id = 'first';
    graph.addNode(first);
    graph.getRootIds();
    const second = createNode('rect');
    second.id = 'second';
    armed = true;
    graph.addNode(second);
    expect(observed).toEqual(['first', 'second']);
  } finally {
    graph.destroy();
    doc.destroy();
  }
});

it('declines native revision authority after a receiver gains a projected prototype', () => {
  const doc = new Y.Doc();
  const graph = new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {});
  const prototype = Object.getPrototypeOf(graph);
  let projectionReads = 0;
  try {
    const node = createNode('rect');
    graph.addNode(node);
    expect(SceneGraph.readNativeRevision(graph)?.complete).toBe(true);
    const projected = Object.create(prototype);
    Object.defineProperty(projected, 'getNode', {
      get() {
        projectionReads += 1;
        return () => ({ ...node, parentId: 'projected' });
      },
    });
    Object.setPrototypeOf(graph, projected);
    expect(SceneGraph.readNativeRevision(graph)).toBeNull();
    expect(projectionReads).toBe(0);
  } finally {
    Object.setPrototypeOf(graph, prototype);
    graph.destroy();
    doc.destroy();
  }
});
