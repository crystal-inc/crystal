import { geometryTestScene } from './_geometryTestScene';
/**
 * SceneGeometrySystem — the generalized "refit container bounds to children" pass.
 *
 * Formerly ComponentSetResizer (componentSet-only). Now gates on the engine
 * predicate `isAutoFittingContainer(node)`, which ORs the node-type flag
 * (groupId: `parenting.autoFitsToChildren`) with the auto-fitting component marker
 * (componentSet). Both refit here — a group hugs its content TIGHT (no padding),
 * a componentSet uses the padding declared by its Engine component config.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';

function makeContext(g: ReturnType<typeof createStandaloneSceneGraph>) {
  const commitEphemeral = vi.fn((fn: () => void) => fn());
  return {
    commitEphemeral,
    context: {
      localScene: geometryTestScene(g),
      state: {
        getGraph: () => g,
        getEditingState: () => ({ nodeId: null }),
        updateComponent: (id: string, key: never, partial: never) =>
          g.updateComponent(id, key, partial),
        commitEphemeral,
      },
    } as never,
  };
}

describe('SceneGeometrySystem — group (tight, no padding)', () => {
  it('refits a group to the exact union of its children', () => {
    const g = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    g.addNode(group);
    const child = createNode('rect', {
      transform: { x: 30, y: 40, width: 100, height: 80, rotation: 0 },
    });
    g.addNode(child, group.id);

    const system = new SceneGeometrySystem();
    const { context, commitEphemeral } = makeContext(g);
    system.init(context);
    system.update();
    expect(commitEphemeral).not.toHaveBeenCalled();

    // Origin shifts to the child's min, size hugs the child EXACTLY (padding 0).
    const t = geometryTestScene(g).getEffectiveNode(group.id)?.components
      .transform;
    expect(t?.x).toBe(30);
    expect(t?.y).toBe(40);
    expect(t?.width).toBe(100);
    expect(t?.height).toBe(80);

    // Child offset-compensated so it doesn't visually move (now local 0,0).
    const ct = geometryTestScene(g).getEffectiveNode(child.id)?.components
      .transform;
    expect(ct?.x).toBe(0);
    expect(ct?.y).toBe(0);
  });
});

describe('SceneGeometrySystem — componentSet', () => {
  it('adds component set padding only while it has multiple variants', () => {
    const g = createStandaloneSceneGraph();
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
      componentSet: { defaultVariantId: '', variantAxes: [] },
      componentVariant: { coordinates: {} },
    });
    g.addNode(set);
    const variant = createNode('frame', {
      transform: { x: 30, y: 40, width: 100, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    g.addNode(variant, set.id);
    // Legacy constraints on a variant must not shift it when the set expands.
    g.updateComponent(variant.id, 'constraints', {
      horizontal: 'max',
      vertical: 'max',
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g).context);
    system.update();

    // A single variant is hugged tightly: no wrapper means no wrapper padding.
    expect(
      geometryTestScene(g).getEffectiveNode(set.id)?.components.transform,
    ).toMatchObject({
      x: 30,
      y: 40,
      width: 100,
      height: 80,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(variant.id)?.components.transform,
    ).toMatchObject({
      x: 0,
      y: 0,
    });

    const secondVariant = createNode('frame', {
      transform: { x: 140, y: 0, width: 100, height: 80, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    g.addNode(secondVariant, set.id);
    system.update();

    // The second variant activates the canonical 20-unit inset on every side.
    expect(
      geometryTestScene(g).getEffectiveNode(set.id)?.components.transform,
    ).toMatchObject({
      x: 10,
      y: -20,
      width: 250,
      height: 160,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(variant.id)?.components.transform,
    ).toMatchObject({
      x: 20,
      y: 60,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(secondVariant.id)?.components
        .transform,
    ).toMatchObject({
      x: 130,
      y: 20,
    });

    g.removeNode(secondVariant.id);
    system.update();

    // Returning to one variant removes the inset without moving the content.
    expect(
      geometryTestScene(g).getEffectiveNode(set.id)?.components.transform,
    ).toMatchObject({
      x: 30,
      y: 40,
      width: 100,
      height: 80,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(variant.id)?.components.transform,
    ).toMatchObject({
      x: 0,
      y: 0,
    });
  });

  it('leaves an empty auto-fitting container untouched (stale bounds)', () => {
    const g = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 5, y: 5, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(group);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g).context);
    system.update();

    // No children → `continue`; the box keeps its author-set bounds.
    const t = geometryTestScene(g).getEffectiveNode(group.id)?.components
      .transform;
    expect(t?.x).toBe(5);
    expect(t?.width).toBe(200);
  });
});
