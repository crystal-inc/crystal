/**
 * SceneGeometrySystem — the generalized "refit container bounds to children" pass.
 *
 * Formerly ComponentSetResizer (componentSet-only). Now gates on the engine
 * predicate `isAutoFittingContainer(node)`, which ORs the node-type flag
 * (group: `parenting.autoFitsToChildren`) with the auto-fitting component marker
 * (componentSet). Both refit here — a group hugs its content TIGHT (no padding),
 * a componentSet insets its variants by COMPONENT_SET_PADDING.
 */
import { describe, it, expect, vi } from "vitest";
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SceneGeometrySystem } from "../../src/systems/SceneGeometryProjection";

function makeContext(g: ReturnType<typeof createStandaloneSceneGraph>) {
  const commitEphemeral = vi.fn((fn: () => void) => fn());
  return {
    commitEphemeral,
    context: {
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

describe("SceneGeometrySystem — group (tight, no padding)", () => {
  it("refits a group to the exact union of its children", () => {
    const g = createStandaloneSceneGraph();
    const group = createNode("group", {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
    });
    g.addNode(group);
    const child = createNode("rect", {
      transform: { x: 30, y: 40, width: 100, height: 80, rotation: 0 },
    });
    g.addNode(child, group.id);

    const system = new SceneGeometrySystem();
    const { context, commitEphemeral } = makeContext(g);
    system.init(context);
    system.update();
    expect(commitEphemeral).toHaveBeenCalledTimes(1);

    // Origin shifts to the child's min, size hugs the child EXACTLY (padding 0).
    const t = g.getNode(group.id)?.components.transform;
    expect(t?.x).toBe(30);
    expect(t?.y).toBe(40);
    expect(t?.width).toBe(100);
    expect(t?.height).toBe(80);

    // Child offset-compensated so it doesn't visually move (now local 0,0).
    const ct = g.getNode(child.id)?.components.transform;
    expect(ct?.x).toBe(0);
    expect(ct?.y).toBe(0);
  });
});

describe("SceneGeometrySystem — componentSet (with padding, no regression)", () => {
  it("still refits a componentSet to its variants + COMPONENT_SET_PADDING", () => {
    const g = createStandaloneSceneGraph();
    const set = createNode("frame", {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
      componentSet: { defaultVariantId: "" },
      component: { isComponent: true },
    });
    g.addNode(set);
    const variant = createNode("frame", {
      transform: { x: 30, y: 40, width: 100, height: 80, rotation: 0 },
      component: { isComponent: true },
    });
    g.addNode(variant, set.id);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g).context);
    system.update();

    // COMPONENT_SET_PADDING = 20 → origin shifts to (min − 20), size = union + 40.
    const t = g.getNode(set.id)?.components.transform;
    expect(t?.x).toBe(10); // 30 − 20
    expect(t?.y).toBe(20); // 40 − 20
    expect(t?.width).toBe(140); // 100 + 40
    expect(t?.height).toBe(120); // 80 + 40

    // Variant compensated to sit at the padding offset (20,20) inside the set.
    const vt = g.getNode(variant.id)?.components.transform;
    expect(vt?.x).toBe(20); // 30 − 10
    expect(vt?.y).toBe(20); // 40 − 20
  });

  it("leaves an empty auto-fitting container untouched (stale bounds)", () => {
    const g = createStandaloneSceneGraph();
    const group = createNode("group", {
      transform: { x: 5, y: 5, width: 200, height: 200, rotation: 0 },
    });
    g.addNode(group);

    const system = new SceneGeometrySystem();
    system.init(makeContext(g).context);
    system.update();

    // No children → `continue`; the box keeps its author-set bounds.
    const t = g.getNode(group.id)?.components.transform;
    expect(t?.x).toBe(5);
    expect(t?.width).toBe(200);
  });
});
