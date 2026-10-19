import fc from 'fast-check';
import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import {
  SYS_NAME,
  TRANSFORM_BASIS,
  TRANSFORM_WIDTH,
} from '../../src/scene/keys';

function fixture(type: Parameters<typeof createNode>[0] = 'rect') {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, Symbol('position-shadow'));
  const node = createNode(type);
  graph.addNode(node);
  return {
    doc,
    nodes,
    graph,
    node,
    dispose() {
      graph.destroy();
      doc.destroy();
    },
  };
}

describe('canonical shadow position precision', () => {
  it('reuses canonical geometry and metadata without rereading them on an x/y edit', () => {
    const f = fixture();
    try {
      const previous = f.graph.getNode(f.node.id)!;
      const yNode = f.nodes.get(f.node.id)!;
      const get = vi.spyOn(yNode, 'get');
      f.doc.transact(() => {
        yNode.set('transform:x', 17);
        yNode.set('transform:y', -0);
      });
      const reads = get.mock.calls.map(([key]) => key);
      get.mockRestore();
      expect(reads.filter((key) => key === TRANSFORM_BASIS)).toHaveLength(0);
      expect(reads.filter((key) => key === TRANSFORM_WIDTH)).toHaveLength(0);
      expect(reads.filter((key) => key === SYS_NAME)).toHaveLength(0);
      const current = f.graph.getNode(f.node.id)!;
      expect(current).toEqual(rebuildShadow(yNode));
      expect(Object.is(current.components.transform.y, -0)).toBe(true);
      expect(current.components.appearance).toBe(
        previous.components.appearance,
      );
      expect(current.components.fills).toBe(previous.components.fills);
      expect(current.components.transform).not.toBe(
        previous.components.transform,
      );
    } finally {
      f.dispose();
    }
  });

  it('matches a full canonical decode after arbitrary geometry and x/y writes', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          'rect',
          'ellipse',
          'polygon',
          'star',
          'path',
          'line',
          'arrow',
          'frame',
          'section',
          'group',
          'image',
          'text',
          'slice',
        ),
        fc.array(
          fc.record({
            x: fc.integer({ min: -10000, max: 10000 }),
            y: fc.integer({ min: -10000, max: 10000 }),
            width: fc.integer({ min: 1, max: 500 }),
            height: fc.integer({ min: 1, max: 500 }),
            rotation: fc.integer({ min: -179, max: 179 }),
            skew: fc.integer({ min: -70, max: 70 }),
            flipHorizontal: fc.boolean(),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        (type, patches) => {
          const f = fixture(type);
          try {
            for (const patch of patches) {
              f.graph.updateComponent(f.node.id, 'transform', patch);
              f.graph.updateComponent(f.node.id, 'transform', {
                x: patch.x + 0.173,
                y: patch.y - 0.211,
              });
              expect(f.graph.getNode(f.node.id)).toEqual(
                rebuildShadow(f.nodes.get(f.node.id)!),
              );
            }
          } finally {
            f.dispose();
          }
        },
      ),
      { numRuns: 200, seed: 20261003 },
    );
  });

  it('keeps full decode for geometry, metadata, parent and recreate in the same transaction', () => {
    const f = fixture();
    try {
      const parent = createNode('frame');
      f.graph.addNode(parent);
      f.graph.batchUpdate(() => {
        f.graph.updateComponent(f.node.id, 'transform', {
          x: 17,
          width: 231,
          rotation: 19,
          skew: -21,
        });
        f.nodes.get(f.node.id)!.set(SYS_NAME, 'renamed');
        f.graph.moveNode(f.node.id, parent.id);
      });
      expect(f.graph.getNode(f.node.id)).toEqual(
        rebuildShadow(f.nodes.get(f.node.id)!),
      );
      f.graph.batchUpdate(() => {
        f.graph.removeNodeOnly(f.node.id);
        f.graph.addNode({
          ...f.node,
          name: 'replacement',
          components: {
            ...f.node.components,
            transform: { ...f.node.components.transform, x: 43, width: 333 },
          },
        });
      });
      expect(f.graph.getNode(f.node.id)).toEqual(
        rebuildShadow(f.nodes.get(f.node.id)!),
      );
      expect(f.graph.getNode(f.node.id)?.name).toBe('replacement');
    } finally {
      f.dispose();
    }
  });

  it('publishes exact canonical positions through undo and redo', () => {
    const f = fixture();
    const undo = new Y.UndoManager(f.nodes, {
      trackedOrigins: new Set([null]),
    });
    try {
      const before = f.graph.getNode(f.node.id);
      f.doc.transact(() => {
        const node = f.nodes.get(f.node.id)!;
        node.set('transform:x', 27);
        node.set('transform:y', -31);
      });
      const after = f.graph.getNode(f.node.id);
      undo.undo();
      expect(f.graph.getNode(f.node.id)).toEqual(before);
      undo.redo();
      expect(f.graph.getNode(f.node.id)).toEqual(after);
      expect(f.graph.getNode(f.node.id)).toEqual(
        rebuildShadow(f.nodes.get(f.node.id)!),
      );
    } finally {
      undo.destroy();
      f.dispose();
    }
  });
});
