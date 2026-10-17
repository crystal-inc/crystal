import { describe, expect, it, vi } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '../../src/scene/LocalScene';

describe('LocalScene background ownership', () => {
  it('keeps normal previews above later background writes and empty pruning', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    graph.addNode(node);
    const scene = new LocalScene(graph);
    const normal = scene.forOwner('normal');
    const background = scene.forOwner('geometry', {
      role: 'derived-background',
    });
    normal.overrideNode(node.id, { transform: { width: 222 } });
    background.overrideNode(node.id, {
      transform: { width: 333, height: 444 },
    });
    expect(scene.getEffectiveNode(node.id)?.components.transform).toMatchObject(
      { width: 222, height: 444 },
    );
    background.releaseOverride(node.id);
    scene
      .forOwner('geometry')
      .overrideNode(node.id, { transform: { width: 555 } });
    expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
      222,
    );
    expect(
      scene.getEffectiveNodeExcluding(node.id, 'remote', { normalOnly: true })
        ?.components.transform.height,
    ).toBe(node.components.transform.height);
    expect(() => scene.forOwner('geometry', { role: 'normal' })).toThrow(
      /role/,
    );
  });
  it('replaces a sparse residual once and stays quiet for equal or empty patches', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    graph.addNode(node);
    const scene = new LocalScene(graph);
    const owner = scene.forOwner('geometry', { role: 'derived-background' });
    const listener = vi.fn();
    scene.subscribe(listener);
    owner.replaceOverride(node.id, { transform: { width: 333, height: 444 } });
    owner.replaceOverride(node.id, { transform: { width: 333, height: 444 } });
    expect(listener).toHaveBeenCalledTimes(1);
    owner.replaceOverride(node.id, { transform: { height: 444 } });
    expect(scene.getEffectiveNode(node.id)?.components.transform).toMatchObject(
      { width: node.components.transform.width, height: 444 },
    );
    expect(listener).toHaveBeenCalledTimes(2);
    owner.replaceOverride(node.id, {});
    owner.replaceOverride(node.id, { transform: {} });
    expect(owner.isEmpty()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(() => scene.forOwner('geometry', { role: 'normal' })).toThrow(
      /role/,
    );
  });

  it.each([false, true])(
    'preserves normal first-write order with reversed background acquisition: %s',
    (backgroundFirst) => {
      const graph = createStandaloneSceneGraph();
      const node = createTestNode('rect');
      graph.addNode(node);
      const scene = new LocalScene(graph);
      if (backgroundFirst)
        scene.forOwner('background', { role: 'derived-background' });
      const firstAcquired = scene.forOwner('first');
      const secondAcquired = scene.forOwner('second');
      const background = scene.forOwner('background', {
        role: 'derived-background',
      });
      secondAcquired.overrideNode(node.id, { transform: { width: 200 } });
      firstAcquired.overrideNode(node.id, { transform: { width: 300 } });
      background.overrideNode(node.id, { transform: { width: 400 } });
      expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
        300,
      );
      expect(
        scene.getEffectiveNodeExcluding(node.id, 'first')?.components.transform
          .width,
      ).toBe(200);
      firstAcquired.clear();
      expect(() => firstAcquired.replaceOverride(node.id, {})).toThrow(
        /released/,
      );
      const reacquired = scene.forOwner('background');
      background.clear();
      expect(() =>
        reacquired.overrideNode(node.id, { transform: { width: 900 } }),
      ).toThrow(/released/);
      const newNormal = scene.forOwner('background');
      newNormal.overrideNode(node.id, { transform: { width: 500 } });
      expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
        500,
      );
      newNormal.clear();
      scene
        .forOwner('background', { role: 'derived-background' })
        .overrideNode(node.id, { transform: { width: 600 } });
      expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
        200,
      );
    },
  );

  it('uses the same tiers for ghosts, topology winners, sibling indices and ID enumeration', () => {
    const graph = createStandaloneSceneGraph();
    const first = createTestNode('rect');
    const second = createTestNode('rect');
    const parentA = createTestNode('frame');
    const parentB = createTestNode('frame');
    for (const node of [first, second, parentA, parentB]) graph.addNode(node);
    const scene = new LocalScene(graph);
    const normal = scene.forOwner('normal');
    const background = scene.forOwner('background', {
      role: 'derived-background',
    });
    normal.overrideNode(first.id, { transform: { width: 222 } });
    normal.overrideNode(second.id, { transform: { width: 333 } });
    normal.reparent(first.id, parentA.id, 'm');
    normal.reorder(second.id, 'm');
    const normalGhost = { ...createTestNode('rect'), parentId: parentA.id };
    normal.addGhost(normalGhost, parentA.id, 'n');
    background.overrideNode(second.id, { transform: { width: 444 } });
    background.overrideNode(first.id, { transform: { width: 555 } });
    background.reparent(first.id, parentB.id, 'z');
    background.reorder(second.id, 'z');
    background.addGhost(
      { ...normalGhost, parentId: parentB.id },
      parentB.id,
      'z',
    );
    expect(scene.getNode(normalGhost.id)).toBe(normalGhost);
    expect(scene.getEffectiveNodeExcluding(normalGhost.id, 'absent')).toBe(
      normalGhost,
    );
    expect(scene.getEffectiveParent(first.id)).toBe(parentA.id);
    expect(scene.getEffectiveParentExcluding(first.id, 'normal')).toBe(
      parentB.id,
    );
    expect(
      scene.getEffectiveParentExcluding(first.id, 'normal', {
        normalOnly: true,
      }),
    ).toBeNull();
    expect(
      scene
        .getEffectiveChildEntries(parentA.id)
        .map(({ id, index }) => [id, index]),
    ).toEqual([
      [first.id, 'm'],
      [normalGhost.id, 'n'],
    ]);
    expect(scene.getEffectiveChildEntries(parentB.id)).toEqual([]);
    expect(scene.getEffectiveChildrenExcluding(parentB.id, 'normal')).toEqual([
      normalGhost.id,
      first.id,
    ]);
    expect(
      scene.getEffectiveChildEntries(null).find(({ id }) => id === second.id)
        ?.index,
    ).toBe('m');
    expect([...scene.overriddenIds()]).toEqual([second.id, first.id]);
    expect(
      [...scene.getEffectiveNodes()].find(({ id }) => id === first.id)
        ?.components.transform.width,
    ).toBe(222);
  });

  it('retains role after canonical removal pruning, and releases it on clearAll and rebind', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    graph.addNode(node);
    const scene = new LocalScene(graph);
    const background = scene.forOwner('background', {
      role: 'derived-background',
    });
    background.replaceOverride(node.id, { transform: { width: 123 } });
    graph.removeNode(node.id);
    scene.handleRealNodeRemoved(node.id);
    expect(background.isEmpty()).toBe(true);
    expect(() => scene.forOwner('background', { role: 'normal' })).toThrow(
      /role/,
    );
    scene.clearAll();
    expect(() => background.replaceOverride(node.id, {})).toThrow(/released/);
    expect(() =>
      scene.forOwner('background', { role: 'normal' }),
    ).not.toThrow();
    const normal = scene.forOwner('background');
    scene.rebind(createStandaloneSceneGraph());
    expect(() => normal.replaceOverride(node.id, {})).toThrow(/released/);
    expect(() =>
      scene.forOwner('background', { role: 'derived-background' }),
    ).not.toThrow();
  });
  it('removes an existing sparse override even after the canonical node disappeared', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    graph.addNode(node);
    const scene = new LocalScene(graph);
    const owner = scene.forOwner('geometry', { role: 'derived-background' });
    owner.replaceOverride(node.id, { transform: { width: 123 } });
    graph.removeNode(node.id);
    owner.replaceOverride(node.id, {});
    expect(owner.isEmpty()).toBe(true);
  });
  it('settles a node with background geometry alone, and names normal previews apart', () => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    const other = createTestNode('rect');
    graph.addNode(node);
    graph.addNode(other);
    const scene = new LocalScene(graph);
    expect(scene.getSettledNode(node.id)).toBe(graph.getNode(node.id));
    scene
      .forOwner('geometry', { role: 'derived-background' })
      .overrideNode(node.id, { transform: { height: 444 } });
    scene
      .forOwner('drag')
      .overrideNode(node.id, { transform: { width: 222 } });
    scene.forOwner('drag').reparent(other.id, node.id);
    // The settled node is the committed one with only derived geometry: a
    // gesture or remote preview is not where the document has settled.
    expect(scene.getSettledNode(node.id)?.components.transform).toMatchObject({
      width: node.components.transform.width,
      height: 444,
    });
    expect(scene.getSettledNode(other.id)).toBe(graph.getNode(other.id));
    expect([...scene.overriddenIds({ normalOnly: true })]).toEqual([node.id]);
    expect([...scene.reparentedIds({ normalOnly: true })]).toEqual([other.id]);
    scene.releaseOwner('drag');
    expect([...scene.overriddenIds({ normalOnly: true })]).toEqual([]);
    expect([...scene.overriddenIds()]).toEqual([node.id]);
    expect(scene.hasDerivedBackground()).toBe(true);
  });
});
