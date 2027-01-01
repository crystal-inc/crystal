import { geometryTestScene } from './_geometryTestScene';
import { drainNodeChanges } from '../_nodeChanges';
import { afterEach, describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, type NodeComponents } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { SceneGraph } from '@repo/engine/scene';
import { createWorkspaceUpdateParts, type WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import type { DirtyFlags } from '../../src/types';

function makeContext(g: SceneGraph) {
  return {
    localScene: geometryTestScene(g),
    state: {
      getGraph: () => g,
      getEditingState: () => ({ nodeId: null }),
      commitEphemeral: (write: () => void) => write(),
      updateComponent: (id: string, key: never, partial: never) =>
        g.updateComponent(id, key, partial),
    },
  } as never;
}

function emptyDirty(): DirtyFlags {
  return {
    isEmpty: true,
    nodes: new Set<string>(),
    nodeTouches: new Map<string, Set<keyof NodeComponents>>(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

it('seeds authored children and re-feeds each resize policy', () => {
  const g = createStandaloneSceneGraph();
  const frameTransform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
  const childTransform = { x: 10, y: 10, width: 20, height: 20, rotation: 0 };
  const maxConstraints = { horizontal: 'max', vertical: 'min' } as const;
  const frame = createNode('frame', { transform: frameTransform });
  const scaleFrame = createNode('frame', { transform: frameTransform });
  const defaultFrame = createNode('frame', { transform: frameTransform });
  const pinned = createNode('rect', {
    transform: childTransform,
    constraints: maxConstraints,
  });
  const scaled = createNode('rect', {
    transform: childTransform,
    constraints: { horizontal: 'scale', vertical: 'scale' },
  });
  const unconfigured = createNode('rect', { transform: childTransform });
  g.addNode(frame);
  g.addNode(scaleFrame);
  g.addNode(defaultFrame);
  g.addNode(pinned, frame.id);
  g.addNode(scaled, scaleFrame.id);
  g.addNode(unconfigured, defaultFrame.id);

  const system = new SceneGeometrySystem();
  system.init(makeContext(g));
  system.update(emptyDirty());
  const view = geometryTestScene(g);
  expect(view.getEffectiveNode(pinned.id)?.components.transform.x).toBe(10);

  g.batchUpdate(() => {
    g.updateComponent(frame.id, 'transform', { width: 200 });
    g.updateComponent(scaleFrame.id, 'transform', { width: 200, height: 200 });
    g.updateComponent(defaultFrame.id, 'transform', {
      width: 300,
      height: 300,
    });
  });
  const dirty = emptyDirty();
  system.update(dirty);

  // Keep the 70px trailing margin, scale both axes, and leave the default child alone.
  expect(view.getEffectiveNode(pinned.id)?.components.transform.x).toBe(110);
  expect(view.getEffectiveNode(scaled.id)?.components.transform).toMatchObject({
    x: 20,
    y: 20,
    width: 40,
    height: 40,
  });
  expect(
    view.getEffectiveNode(unconfigured.id)?.components.transform,
  ).toMatchObject({
    x: 10,
    y: 10,
    width: 20,
    height: 20,
  });
  expect(dirty.nodes.has(pinned.id)).toBe(true);
  expect(dirty.nodeTouches.get(pinned.id)?.has('transform')).toBe(true);
});

it('reflows children inside groups against the frame when the frame is resized by a write', () => {
  const g = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  const outer = createNode('group', {
    transform: { x: 10, y: 10, width: 80, height: 80, rotation: 0 },
  });
  const inner = createNode('group', {
    transform: { x: 0, y: 0, width: 80, height: 80, rotation: 0 },
  });
  const scaled = createNode('path', {
    transform: { x: 0, y: 0, width: 40, height: 40, rotation: 0 },
    constraints: { horizontal: 'scale', vertical: 'scale' },
    path: {
      fillRule: 'nonzero',
      subPaths: [
        {
          closed: true,
          vertices: [
            [0, 0],
            [40, 0],
            [40, 40],
          ].map(([x, y]) => ({
            x: x!,
            y: y!,
            handleIn: null,
            handleOut: null,
            vertexType: 'disconnected' as const,
          })),
        },
      ],
    },
  });
  const pinned = createNode('rect', {
    transform: { x: 60, y: 60, width: 20, height: 20, rotation: 0 },
    constraints: { horizontal: 'max', vertical: 'center' },
  });
  g.addNode(frame);
  g.addNode(outer, frame.id);
  g.addNode(inner, outer.id);
  g.addNode(scaled, inner.id);
  g.addNode(pinned, inner.id);
  const system = new SceneGeometrySystem();
  system.init(makeContext(g));
  try {
    system.update(emptyDirty());
    g.updateComponent(frame.id, 'transform', { width: 300, height: 200 });
    system.update(emptyDirty());
    const view = geometryTestScene(g);
    const world = (id: string) => {
      const t = { ...view.getEffectiveNode(id)!.components.transform };
      for (let p = view.getEffectiveNode(id)!.parentId; p;) {
        const parent = view.getEffectiveNode(p)!;
        t.x += parent.components.transform.x;
        t.y += parent.components.transform.y;
        p = parent.parentId;
      }
      return { x: t.x, y: t.y, width: t.width, height: t.height };
    };
    // Scale ×3 / ×2 against the frame, not the group: (10,10,40,40).
    expect(world(scaled.id)).toEqual({ x: 30, y: 20, width: 120, height: 80 });
    // Its path data follows the box.
    expect(
      view.getEffectiveNode(scaled.id)!.components.path!.subPaths[0]!
        .vertices[2],
    ).toMatchObject({ x: 120, y: 80 });
    // Max keeps the 10px right margin; center keeps its offset from the middle.
    expect(world(pinned.id)).toEqual({ x: 270, y: 120, width: 20, height: 20 });
    // Both groups hug the result.
    expect(world(outer.id)).toEqual({ x: 30, y: 20, width: 260, height: 120 });
    expect(world(inner.id)).toEqual(world(outer.id));
  } finally {
    system.destroy();
    g.destroy();
  }
});

it('seeds a recreated frame without applying the previous size under the same id', () => {
  const g = createStandaloneSceneGraph();
  const frameTransform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };
  const makeChild = () =>
    createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
      constraints: { horizontal: 'max', vertical: 'min' },
    });
  const frame = createNode('frame', {
    transform: { ...frameTransform, width: 200 },
  });
  const child = makeChild();
  g.addNode(frame);
  g.addNode(child, frame.id);
  const system = new SceneGeometrySystem();
  system.init(makeContext(g));
  try {
    system.update(emptyDirty());
    const view = geometryTestScene(g);
    expect(view.getEffectiveNode(child.id)?.components.transform.x).toBe(10);
    drainNodeChanges(g);

    g.removeNode(frame.id);
    const removed = drainNodeChanges(g);
    expect(removed.nodes.has(frame.id)).toBe(true);
    expect(removed.nodes.has(child.id)).toBe(true);
    system.update({ ...emptyDirty(), ...removed, isEmpty: false });

    const replacement = createNode('frame', { transform: frameTransform });
    g.addNode({ ...replacement, id: frame.id });
    g.addNode({ ...makeChild(), id: child.id }, frame.id);
    system.update(emptyDirty());
    // Keeping the previous 200px baseline would move this child left by 100px.
    expect(view.getEffectiveNode(child.id)?.components.transform.x).toBe(10);
  } finally {
    system.destroy();
    g.destroy();
  }
});

describe('SceneGeometrySystem: auto-layout ownership', () => {
  it('keeps flow solver-owned while resolving absolute constraints after parent resize', () => {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    });
    g.addNode(frame);
    g.updateComponent(frame.id, 'children', {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    });
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
    });
    g.addNode(child, frame.id);
    g.updateComponent(child.id, 'constraints', {
      horizontal: 'max',
      vertical: 'max',
    });
    const absolutes = [
      ['max', 'max'],
      ['center', 'center'],
      ['stretch', 'stretch'],
      ['scale', 'scale'],
    ].map(([horizontal, vertical], index) => {
      const absolute = createNode('rect', {
        transform: { x: 20, y: 20, width: 20, height: 19, rotation: 0 },
        layoutChild: {
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'absolute',
          bounds: { horizontal: {}, vertical: {} },
        },
        constraints: {
          horizontal: horizontal as 'max' | 'center' | 'stretch' | 'scale',
          vertical: vertical as 'max' | 'center' | 'stretch' | 'scale',
        },
      });
      absolute.id = `absolute-${index}`;
      g.addNode(absolute, frame.id);
      return absolute;
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());
    g.updateComponent(frame.id, 'transform', { width: 300, height: 200 });
    system.update(emptyDirty());

    const t = geometryTestScene(g).getEffectiveNode(child.id)?.components
      .transform;
    expect(t?.x).toBe(0);
    expect(t?.y).toBe(0);
    expect(
      geometryTestScene(g).getEffectiveNode(absolutes[0]!.id)?.components
        .transform,
    ).toMatchObject({
      x: 120,
      y: 120,
      width: 20,
      height: 19,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(absolutes[1]!.id)?.components
        .transform,
    ).toMatchObject({
      x: 70,
      y: 70,
      width: 20,
      height: 19,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(absolutes[2]!.id)?.components
        .transform,
    ).toMatchObject({
      x: 20,
      y: 20,
      width: 120,
      height: 119,
    });
    expect(
      geometryTestScene(g).getEffectiveNode(absolutes[3]!.id)?.components
        .transform,
    ).toMatchObject({
      x: 30,
      y: 40,
      width: 30,
      height: 38,
    });
  });
});

describe('SceneGeometrySystem: skips a constraint-less container (group)', () => {
  it('does NOT reflow a group child with a max constraint on group resize', () => {
    const g = createStandaloneSceneGraph();
    // A group is `constrainsChildren: false`. It scales its children rigidly
    // with its box, so constraint resolution must never touch them.
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    g.addNode(group);
    const child = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
    });
    g.addNode(child, group.id);
    // A `max` constraint would re-pin the child to the right IF constraints ran.
    g.updateComponent(child.id, 'constraints', {
      horizontal: 'max',
      vertical: 'min',
    });

    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty()); // seed
    g.updateComponent(group.id, 'transform', { width: 400 });
    system.update(emptyDirty());

    // The group skips constraints and follows its boxless auto-fit policy.
    const t = geometryTestScene(g).getEffectiveNode(child.id)?.components
      .transform;
    expect(t?.x).toBe(0);
    expect(t?.y).toBe(0);
  });
});

describe('a frame nested in a group inside a resized frame', () => {
  for (const [label, rotation] of [
    ['an axis-aligned group', 0],
    ['a turned group', 90],
  ] as const)
    it(`places the nested frame's layers by its own constraints, once, in ${label}`, () => {
      const g = createStandaloneSceneGraph();
      const box = (x: number, y: number, width: number, height: number) => ({
        x,
        y,
        width,
        height,
        rotation: 0,
      });
      const outer = createNode('frame', { transform: box(0, 0, 100, 100) });
      const group = createNode('group', {
        transform: { ...box(0, 0, 100, 100), rotation },
        constraints: { horizontal: 'scale', vertical: 'scale' },
      });
      const nested = createNode('frame', { transform: box(0, 0, 50, 50) });
      const pinned = createNode('rect', { transform: box(10, 10, 10, 10) });
      const scaled = createNode('rect', {
        transform: box(10, 30, 10, 10),
        constraints: { horizontal: 'scale', vertical: 'scale' },
      });
      const corner = createNode('rect', { transform: box(80, 80, 20, 20) });
      g.addNode(outer);
      g.addNode(group, outer.id);
      g.addNode(nested, group.id);
      g.addNode(pinned, nested.id);
      g.addNode(scaled, nested.id);
      g.addNode(corner, group.id);
      const system = new SceneGeometrySystem();
      system.init(makeContext(g));
      try {
        system.update(emptyDirty());
        g.updateComponent(outer.id, 'transform', { width: 200, height: 200 });
        system.update(emptyDirty());
        const view = geometryTestScene(g);
        const local = (id: string) => {
          const { x, y, width, height } =
            view.getEffectiveNode(id)!.components.transform;
          return { x, y, width, height };
        };
        // The group's layers scale ×2 with it: the nested frame among them.
        expect(local(nested.id)).toEqual({
          x: 0,
          y: 0,
          width: 100,
          height: 100,
        });
        expect(local(corner.id)).toEqual({
          x: 160,
          y: 160,
          width: 40,
          height: 40,
        });
        // Inside the nested frame its own constraints decide: the default pin
        // keeps its place, a scaled layer is scaled ×2 exactly once.
        expect(local(pinned.id)).toEqual({
          x: 10,
          y: 10,
          width: 10,
          height: 10,
        });
        expect(local(scaled.id)).toEqual({
          x: 20,
          y: 60,
          width: 20,
          height: 20,
        });
      } finally {
        system.destroy();
        g.destroy();
      }
    });
});

describe('a resize written together with its reflowed layers', () => {
  // A collaborator's committed resize, an undo or a redo writes the frame's
  // size and the answer for every layer it reflowed in one transaction. A
  // layer inside a group carries that answer as well: it is not reflowed a
  // second time from the size the frame had before.
  function scene(inGroup: boolean) {
    const g = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const group = createNode('group', {
      transform: { x: 60, y: 60, width: 30, height: 30, rotation: 0 },
    });
    const anchor = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      constraints: { horizontal: 'max', vertical: 'min' },
    });
    const pinned = createNode('rect', {
      transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
      constraints: { horizontal: 'max', vertical: 'min' },
    });
    const stretched = createNode('rect', {
      transform: { x: 0, y: 20, width: 30, height: 10, rotation: 0 },
      constraints: { horizontal: 'stretch', vertical: 'min' },
    });
    g.addNode(frame);
    if (inGroup) g.addNode(group, frame.id);
    const parentId = inGroup ? group.id : frame.id;
    for (const node of [anchor, pinned, stretched]) {
      if (!inGroup) {
        node.components.transform.x += 60;
        node.components.transform.y += 60;
      }
      g.addNode(node, parentId);
    }
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    system.update(emptyDirty());
    const world = (id: string) => {
      const view = geometryTestScene(g);
      const node = view.getEffectiveNode(id)!;
      const parent = view.getEffectiveNode(node.parentId!)!;
      const t = node.components.transform;
      return {
        x: t.x + (inGroup ? parent.components.transform.x : 0),
        width: t.width,
      };
    };
    return {
      g,
      system,
      frame,
      group,
      anchor,
      pinned,
      stretched,
      world,
    };
  }

  for (const inGroup of [false, true])
    it(`keeps the written answer ${inGroup ? 'inside a group' : 'for a direct child'}`, () => {
      const { g, system, frame, group, anchor, pinned, stretched, world } =
        scene(inGroup);
      try {
        // Widened by 100: max layers move by 100, the stretched one grows by
        // 100. Inside the group the writer refits the group and keeps the
        // layers' local boxes where it can.
        g.batchUpdate(() => {
          g.updateComponent(frame.id, 'transform', { width: 200 });
          if (inGroup) {
            g.updateComponent(group.id, 'transform', { width: 130 });
            g.updateComponent(anchor.id, 'transform', { x: 100 });
            g.updateComponent(pinned.id, 'transform', { x: 110 });
            g.updateComponent(stretched.id, 'transform', { width: 130 });
          } else {
            g.updateComponent(anchor.id, 'transform', { x: 160 });
            g.updateComponent(pinned.id, 'transform', { x: 170 });
            g.updateComponent(stretched.id, 'transform', { width: 130 });
          }
        });
        system.update(emptyDirty());
        system.update(emptyDirty());
        expect(world(anchor.id)).toEqual({ x: 160, width: 10 });
        expect(world(pinned.id)).toEqual({ x: 170, width: 20 });
        expect(world(stretched.id)).toEqual({ x: 60, width: 130 });
      } finally {
        system.destroy();
        g.destroy();
      }
    });

  it('keeps the answer a writer gave by moving the group around a layer', () => {
    const { g, system, frame, group, anchor, pinned, stretched, world } =
      scene(true);
    try {
      // Narrowed by 50 with every layer pinned right: the writer moves the
      // group and leaves the layers' local boxes alone.
      g.batchUpdate(() => {
        g.updateComponent(stretched.id, 'constraints', {
          horizontal: 'max',
          vertical: 'min',
        });
      });
      system.update(emptyDirty());
      g.batchUpdate(() => {
        g.updateComponent(frame.id, 'transform', { width: 50 });
        g.updateComponent(group.id, 'transform', { x: 10 });
      });
      system.update(emptyDirty());
      system.update(emptyDirty());
      expect(world(anchor.id)).toEqual({ x: 10, width: 10 });
      expect(world(pinned.id)).toEqual({ x: 20, width: 20 });
      expect(world(stretched.id)).toEqual({ x: 10, width: 30 });
    } finally {
      system.destroy();
      g.destroy();
    }
  });
});

describe('a resize whose layers arrive in several steps', () => {
  // An imported SVG in a frame: every level scales with the one around it.
  const scale = { horizontal: 'scale', vertical: 'scale' } as const;
  const square = (size: number) => ({
    x: 0,
    y: 0,
    width: size,
    height: size,
    rotation: 0,
  });
  const SMALL = {
    frame: { width: 50, height: 50 },
    drawing: { width: 50, height: 50 },
    shape: { x: 5, y: 5, width: 20, height: 20 },
  };
  const LARGE = {
    frame: { width: 100, height: 100 },
    drawing: { width: 100, height: 100 },
    shape: { x: 10, y: 10, width: 40, height: 40 },
  };
  type Boxes = typeof SMALL;

  function addDrawing(g: SceneGraph, boxes: Boxes) {
    for (const [id, parentId] of [
      ['frame', null],
      ['drawing', 'frame'],
      ['shape', 'drawing'],
    ] as const) {
      const node = createNode(id === 'shape' ? 'rect' : 'frame', {
        transform: { ...square(0), ...boxes[id] },
        ...(parentId ? { constraints: scale } : {}),
      });
      node.id = id;
      g.addNode(node, parentId);
    }
  }
  const resize = (g: SceneGraph, boxes: Boxes) => {
    for (const id of ['frame', 'drawing', 'shape'] as const)
      g.updateComponent(id, 'transform', boxes[id]);
  };

  const open: { destroy(): unknown }[] = [];
  afterEach(async () => {
    for (const each of open.splice(0).reverse()) await each.destroy();
  });

  /** The canvas over `g`, settled. */
  function canvas(g: SceneGraph) {
    const system = new SceneGeometrySystem();
    system.init(makeContext(g));
    open.push(system);
    const frame = () => {
      const changed = drainNodeChanges(g);
      const isEmpty = changed.nodes.size === 0;
      system.update({ ...emptyDirty(), ...changed, isEmpty });
    };
    frame();
    const box = (id: string) =>
      geometryTestScene(g).getEffectiveNode(id)!.components.transform;
    return {
      frame,
      box,
      expectShown(boxes: Boxes) {
        frame();
        frame();
        for (const id of ['frame', 'drawing', 'shape'] as const)
          expect(box(id), id).toMatchObject(boxes[id]);
      },
    };
  }
  function standalone() {
    const g = createStandaloneSceneGraph();
    open.push(g);
    addDrawing(g, LARGE);
    return { g, shown: canvas(g) };
  }

  it('keeps a layer written after its frame was resized, before a frame is drawn', () => {
    const { g, shown } = standalone();
    resize(g, SMALL);
    shown.expectShown(SMALL);
  });

  it('reflows a layer written before its frame is resized on its own', () => {
    const { g, shown } = standalone();
    g.updateComponent('drawing', 'transform', { width: 80, height: 80 });
    g.updateComponent('frame', 'transform', SMALL.frame);
    shown.frame();
    shown.frame();
    expect(shown.box('drawing')).toMatchObject({ width: 40, height: 40 });
  });

  it('keeps a layer the resizing write adds or moves in, not one it only reorders', () => {
    const { g, shown } = standalone();
    for (const [id, parentId] of [
      ['outside', null],
      ['sibling', 'frame'],
    ] as const) {
      const node = createNode('rect', {
        transform: square(40),
        constraints: scale,
      });
      node.id = id;
      g.addNode(node, parentId);
    }
    shown.frame();
    g.batchUpdate(() => {
      g.updateComponent('frame', 'transform', SMALL.frame);
      const added = createNode('rect', {
        transform: square(40),
        constraints: scale,
      });
      added.id = 'added';
      g.addNode(added, 'frame');
      g.moveNode('outside', 'frame');
      g.reorderChildren('frame', ['sibling', 'drawing', 'added', 'outside']);
    });
    shown.frame();
    shown.frame();
    for (const id of ['added', 'outside'])
      expect(shown.box(id), id).toMatchObject({ width: 40, height: 40 });
    expect(shown.box('sibling')).toMatchObject({ width: 20, height: 20 });
  });

  // A large received write is integrated over several transactions. A resize
  // names the frame before its layers, undoing it names them the other way.
  describe.each(['resize', 'undo'] as const)('%s received in parts', (kind) => {
    it.each([
      ['with nothing drawn in between', false],
      ['with a frame drawn after each part', true],
    ])('is not applied to the layers again, %s', async (_label, drawn) => {
      const page = (doc: WorkspaceDoc) => doc.getPages()[0]!.sceneGraph;
      const author = await WorkspaceTesting.open({ workspaceId: 'author' });
      open.push(author);
      const g = page(author);
      g.batchUpdate(() => addDrawing(g, LARGE));
      author.undo.stopCapturing();
      if (kind === 'undo') g.batchUpdate(() => resize(g, SMALL));
      const receiver = await WorkspaceTesting.openFromUpdate(
        { workspaceId: 'receiver' },
        Y.encodeStateAsUpdate(author.ydoc),
      );
      open.push(receiver);
      const shown = canvas(page(receiver));
      const before = Y.encodeStateVector(author.ydoc);
      if (kind === 'undo') author.undo.undo();
      else g.batchUpdate(() => resize(g, SMALL));
      const parts = createWorkspaceUpdateParts(
        receiver.ydoc,
        Y.encodeStateAsUpdate(author.ydoc, before),
      );
      let applied = 0;
      for (let part = parts.next(1); part; part = parts.next(1)) {
        if (!part.apply) continue;
        part.apply({ kind: 'received' });
        applied += 1;
        if (drawn) shown.frame();
      }
      expect(applied).toBeGreaterThan(1);
      shown.expectShown(kind === 'undo' ? LARGE : SMALL);
    });
  });
});
