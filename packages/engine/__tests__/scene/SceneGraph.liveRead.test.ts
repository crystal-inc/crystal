import * as Y from 'yjs';
import { uniformValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import {
  createTextBodyCarrier,
  textBodyStoreFor,
} from '../../src/scene/textBodyStore';
import { TEXT_BODY } from '../../src/scene/keys';
import {
  COMPONENT_PROPERTIES,
  EFFECTS,
  FILLS,
  STROKES,
  SYS_NAME,
  SYS_PARENT_ID,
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
      graph.batchUpdate(() => {
        expect(graph.getNode('rect')).toBe(before);
        const node = nodes.get('rect')!;
        for (const x of [10, 25, -4]) {
          graph.updateComponent('rect', 'transform', { x });
          const read = graph.getNode('rect')!;
          expect(read).toEqual(rebuildShadow(node));
          expect(read.components.appearance).toBe(before.components.appearance);
          expect(read.components.fills).toBe(before.components.fills);
          expect(read.components.transform.x).toBe(x);
        }
        graph.updateNode('rect', { name: 'renamed' });
        graph.moveNode('rect', 'parent');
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

  it('reads raw writes made inside a transaction the engine did not open', () => {
    const { doc, nodes, graph } = fixture();
    try {
      graph.addNode({ ...createNode('frame'), id: 'parent' });
      doc.transact(() => {
        const node = nodes.get('rect')!;
        for (const x of [10, 25, -4]) {
          node.set(TRANSFORM_X, x);
          expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
        }
        node.set(SYS_NAME, 'renamed');
        node.set(SYS_PARENT_ID, 'parent');
        expect(graph.getNode('rect')).toEqual(rebuildShadow(node));
        expect(graph.getAllNodes().get('rect')).toEqual(rebuildShadow(node));
        expect(graph.getNodeLive('rect')).toEqual(rebuildShadow(node));
        expect(graph.getChildIds('parent')).toEqual(['rect']);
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
      graph.batchUpdate(() => {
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
        // A writer outside the graph API declares what it wrote.
        const replacement = createTextBodyCarrier({ type: 'doc', content: [] });
        nodes.get('text')!.set(TEXT_BODY, replacement);
        graph.noteComponentWrite('text', 'text');
        expect(graph.getNode('text')?.components.text?.doc).toBe(
          textBodyStoreFor(doc).fragment(replacement),
        );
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
