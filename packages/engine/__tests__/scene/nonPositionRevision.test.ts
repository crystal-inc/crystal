import { expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  SceneGraph,
  TRANSFORM_X,
  SYS_NAME,
  TRANSFORM_WIDTH,
  SYS_PARENT_ID,
} from '../../src/scene';
import { createNode } from '../../src/nodes';
function fixture() {
  const doc = new Y.Doc(),
    nodes = doc.getMap<Y.Map<unknown>>('nodes'),
    graph = new SceneGraph(doc, nodes, Symbol('epoch'));
  const rect = createNode('rect');
  graph.addNode(rect);
  return {
    doc,
    nodes,
    graph,
    rect,
    close() {
      graph.destroy();
      doc.destroy();
    },
  };
}
it('canonical nonposition epoch keeps exact XY but advances for all nonposition publication', () => {
  const f = fixture();
  try {
    const e = f.graph.getNonPositionVersion(),
      v = f.graph.getVersion();
    f.graph.updateComponent(f.rect.id, 'transform', { x: 10, y: 20 });
    expect(f.graph.getNonPositionVersion()).toBe(e);
    expect(f.graph.getVersion()).toBe(v + 1);
    f.graph.updateComponent(f.rect.id, 'transform', { width: 123 });
    expect(f.graph.getNonPositionVersion()).toBe(e + 1);
    f.graph.batchUpdate(() => {
      f.graph.updateNode(f.rect.id, { name: 'Changed' });
      f.graph.updateComponent(f.rect.id, 'transform', { x: 20 });
    });
    expect(f.graph.getNonPositionVersion()).toBe(e + 2);
    f.graph.updateComponent(f.rect.id, 'appearance', { opacity: 0.3 });
    expect(f.graph.getNonPositionVersion()).toBe(e + 3);
    f.graph.removeNode(f.rect.id);
    expect(f.graph.getNonPositionVersion()).toBe(e + 4);
    f.graph.addNode(f.rect);
    expect(f.graph.getNonPositionVersion()).toBe(e + 5);
  } finally {
    f.close();
  }
});
it('ignores transient metadata with no net change when the remaining writes are XY', () => {
  const f = fixture();
  try {
    const epoch = f.graph.getNonPositionVersion();
    const structural = f.graph.getStructuralVersion();
    const version = f.graph.getVersion();
    const node = f.nodes.get(f.rect.id)!;
    f.doc.transact(() => {
      node.set('unknown:transient', 'temporary');
      node.delete('unknown:transient');
      node.set(TRANSFORM_X, 50);
    });
    expect(f.graph.getNode(f.rect.id)!.components.transform.x).toBe(50);
    expect(f.graph.getNonPositionVersion()).toBe(epoch);
    expect(f.graph.getStructuralVersion()).toBe(structural);
    expect(f.graph.getVersion()).toBe(version + 1);
  } finally {
    f.close();
  }
});
it.each([SYS_NAME, TRANSFORM_WIDTH, SYS_PARENT_ID, 'unknown:unclassified'])(
  'full+XY net batch cannot reuse nonposition epoch: %s',
  (key) => {
    const f = fixture();
    try {
      const e = f.graph.getNonPositionVersion(),
        node = f.nodes.get(f.rect.id)!;
      f.doc.transact(() => {
        node.set(
          key,
          key === TRANSFORM_WIDTH
            ? 123
            : key === SYS_PARENT_ID
              ? null
              : 'Changed',
        );
        node.set(TRANSFORM_X, 50);
      });
      // Even a conservatively published parent write requires full provenance.
      expect(f.graph.getNonPositionVersion()).toBe(e + 1);
    } finally {
      f.close();
    }
  },
);
it('recreated node followed by precise XY cannot retain old presentation', () => {
  const f = fixture();
  try {
    const e = f.graph.getNonPositionVersion();
    f.graph.batchUpdate(() => {
      f.graph.removeNode(f.rect.id);
      f.graph.addNode({ ...f.rect, name: 'Recreated' });
    });
    f.graph.updateComponent(f.rect.id, 'transform', { x: 20 });
    expect(f.graph.getNonPositionVersion()).toBe(e + 1);
  } finally {
    f.close();
  }
});
