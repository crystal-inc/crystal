import { describe, expect, it } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { showsLocalPreview } from '@/features/editor/core/workspace/showsLocalPreview';

function setup() {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  graph.addNode(node);
  return { node, scene: new LocalScene(graph) };
}
const idle = { getLocalPresence: () => null };

describe('showsLocalPreview', () => {
  it('ignores geometry the canvas keeps privately to draw the file', () => {
    // An agent's content keeps a derived-background owner for as long as the
    // file is open: the canvas must still count as showing only the file.
    const { node, scene } = setup();
    scene
      .forOwner('geometry', { role: 'derived-background' })
      .replaceOverride(node.id, { transform: { width: 300 } });
    expect(scene.isEmpty()).toBe(false);
    expect(showsLocalPreview(scene, idle)).toBe(false);
  });

  it('counts a preview drawn over the file and a gesture in flight', () => {
    const { node, scene } = setup();
    expect(showsLocalPreview(scene, idle)).toBe(false);
    expect(showsLocalPreview(null, { getLocalPresence: () => ({}) })).toBe(
      true,
    );
    scene.forOwner('drag').overrideNode(node.id, { transform: { x: 40 } });
    expect(showsLocalPreview(scene, idle)).toBe(true);
  });
});
