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

  it('reads an overlay change at once, including inside an owner batch', () => {
    const { node, scene, background } = setup();
    scene.getEffectiveNode(node.id);
    background.replaceOverride(node.id, { transform: { width: 410 } });
    expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(410);
    const preview = scene.forOwner('preview');
    preview.batch(() => {
      preview.overrideNode(node.id, { transform: { height: 77 } });
      // The batch's notification is still pending; the read is not.
      expect(scene.getEffectiveNode(node.id)?.components.transform).toMatchObject({
        width: 410,
        height: 77,
      });
      preview.setHidden(node.id, true);
      expect(scene.getEffectiveNode(node.id)).toBeUndefined();
    });
    preview.clear();
    expect(scene.getEffectiveNode(node.id)?.components.transform).toMatchObject({
      width: 410,
      height: node.components.transform.height,
    });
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
    expect(scene.getEffectiveNode(node.id)?.components.transform).toMatchObject({
      width: 300,
      height: 123,
    });
    graph.removeNode(node.id);
    expect(scene.getEffectiveNode(node.id)).toBeUndefined();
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
