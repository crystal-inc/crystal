import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '../../src/scene/LocalScene';

function setup() {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  graph.addNode(node);
  const scene = new LocalScene(graph);
  const background = scene.forOwner('geometry', { role: 'derived-background' });
  background.replaceOverride(node.id, { transform: { width: 300 } });
  return { graph, node, scene, background };
}

describe('LocalScene effective reads', () => {
  it('merges an overridden node once until something changes', () => {
    const { node, scene } = setup();
    const first = scene.getEffectiveNode(node.id);
    expect(first?.components.transform.width).toBe(300);
    // The same merged node, not a fresh merge of the same patch.
    expect(scene.getEffectiveNode(node.id)).toBe(first);
  });

  it('keeps the other merged nodes when the overlay changes one', () => {
    const { graph, node, scene, background } = setup();
    const other = createTestNode('rect');
    graph.addNode(other);
    background.replaceOverride(other.id, { transform: { width: 500 } });
    const kept = scene.getEffectiveNode(node.id);
    background.replaceOverride(other.id, { transform: { width: 510 } });
    scene.forOwner('preview').setHidden(other.id, true);
    expect(scene.getEffectiveNode(node.id)).toBe(kept);
  });

  it('reads an overlay change at once, including inside an owner batch', () => {
    const { node, scene, background } = setup();
    scene.getEffectiveNode(node.id);
    background.replaceOverride(node.id, { transform: { width: 410 } });
    expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
      410,
    );
    const preview = scene.forOwner('preview');
    preview.batch(() => {
      preview.overrideNode(node.id, { transform: { height: 77 } });
      // The batch's notification is still pending; the read is not.
      expect(
        scene.getEffectiveNode(node.id)?.components.transform,
      ).toMatchObject({
        width: 410,
        height: 77,
      });
      preview.setHidden(node.id, true);
      expect(scene.getEffectiveNode(node.id)).toBeUndefined();
    });
    preview.clear();
    expect(scene.getEffectiveNode(node.id)?.components.transform).toMatchObject(
      {
        width: 410,
        height: node.components.transform.height,
      },
    );
  });

  it('reads parent changes from the overlay and the graph at once', () => {
    const { graph, node, scene } = setup();
    const frame = createTestNode('frame');
    graph.addNode(frame);
    expect(scene.getEffectiveParent(node.id)).toBeNull();
    const preview = scene.forOwner('preview');
    preview.reparent(node.id, frame.id);
    expect(scene.getEffectiveParent(node.id)).toBe(frame.id);
    preview.clear();
    expect(scene.getEffectiveParent(node.id)).toBeNull();
    graph.moveNode(node.id, frame.id);
    expect(scene.getEffectiveParent(node.id)).toBe(frame.id);
  });

  it('reads a canonical change under an unchanged overlay', () => {
    const { graph, node, scene } = setup();
    scene.getEffectiveNode(node.id);
    graph.updateComponent(node.id, 'transform', { height: 123 });
    expect(scene.getEffectiveNode(node.id)?.components.transform).toMatchObject(
      {
        width: 300,
        height: 123,
      },
    );
    graph.removeNode(node.id);
    expect(scene.getEffectiveNode(node.id)).toBeUndefined();
  });

  it('keeps no read of a node the overlay leaves alone', () => {
    const { graph, node, scene } = setup();
    const others = Array.from({ length: 50 }, () => {
      const other = createTestNode('rect');
      graph.addNode(other);
      return other;
    });
    const frame = createTestNode('frame');
    graph.addNode(frame);
    scene.forOwner('preview').reparent(others[0]!.id, frame.id);
    for (const other of others) {
      expect(scene.getEffectiveNode(other.id)).toBe(graph.getNode(other.id));
      scene.getEffectiveParent(other.id);
    }
    expect(scene.getEffectiveParent(others[1]!.id)).toBeNull();
    expect(scene.getEffectiveParent(others[0]!.id)).toBe(frame.id);
    scene.getEffectiveNode(node.id);
    const reads = scene as unknown as {
      effectiveReads: Map<string, unknown>;
      effectiveParents: Map<string, unknown>;
    };
    // Only what the overlay changes is remembered.
    expect([...reads.effectiveReads.keys()]).toEqual([node.id]);
    expect([...reads.effectiveParents.keys()]).toEqual([others[0]!.id]);
  });

  it('forgets every read on release and rebind', () => {
    const { node, scene } = setup();
    scene.getEffectiveNode(node.id);
    scene.releaseOwner('geometry');
    expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
      node.components.transform.width,
    );
    const other = createStandaloneSceneGraph();
    scene.rebind(other);
    expect(scene.getEffectiveNode(node.id)).toBeUndefined();
  });
});
