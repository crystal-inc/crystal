import { LayoutLiveEditSession } from '../../src/systems/SceneGeometryProjection';
import * as flexLayout from '@repo/engine/layout';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { LocalScene, componentLayerId } from '@repo/engine/scene';
/**
 * Unit tests for `SelectionHandler.updateHover` — the hover routing logic
 * driven by `onPointerMove`. Three paths feed into hover state:
 *
 *   1. Wrong active tool → clear hover, return.
 *   2. Container-label hit testing (screen-space) → label hover wins
 *      over body and bypasses drill scope (top-level frames are reachable
 *      only via their label).
 *   3. Engine `hitTest` + `findClickTarget` (step-by-step drill through the
 *      scope of open containers).
 *
 * The container-label boundary is faked so the test never builds the real
 * label-layout/text pipeline.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

import { SelectionHandler } from '../../src/interactions/handlers/SelectionHandler';
import { reconcileSpatialIndex } from '../../src/systems/SpatialIndexSystem';
import {
  down,
  primaryDown,
  primaryFlags,
  makeCanvas,
  makeHarness,
  move,
  shiftDown,
  shiftUp,
  up,
} from './_selectionHarness';
import { boxGesturePresence, dragPresence } from '../_gesturePresence';
import { targetSelection } from '../_sceneSelection';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';

describe('SelectionHandler.updateHover (onPointerMove)', () => {
  let handler: SelectionHandler;

  beforeEach(() => {
    handler = new SelectionHandler();
  });

  it('resolves viewport points through native hierarchy and labels without changing selection or hover', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400 },
    });
    const nested = createTestNode('frame', {
      transform: { x: 20, y: 20, width: 200, height: 200 },
    });
    const child = createTestNode('rect', {
      transform: { x: 20, y: 20, width: 80, height: 80 },
    });
    graph.addNode(frame);
    graph.addNode(nested, frame.id);
    graph.addNode(child, nested.id);
    const h = makeHarness(graph);
    h.ctx.state.isEditable = () => false;
    h.ctx.state.getViewport = () => ({ x: 100, y: 50, scale: 2 });
    handler.init(h.ctx);
    const point = { x: 240, y: 190 };
    try {
      expect(handler.resolveTarget(point)).toEqual({
        kind: 'node',
        nodeId: nested.id,
      });
      expect(handler.resolveTarget(point, true)).toEqual({
        kind: 'node',
        nodeId: child.id,
      });
      expect(h.ctx.state.setHovered).not.toHaveBeenCalled();
      expect(h.ctx.state.select).not.toHaveBeenCalled();
      handler.onPointerMove(move(point.x, point.y), makeCanvas());
      expect(h.selection.hoveredId).toBe(nested.id);
      // A label yields to content drawn under the pointer, so point at the
      // name band above the frame (world 20, -10).
      const labelPoint = { x: 140, y: 30 };
      h.setLabelHit(frame.id);
      expect(handler.resolveTarget(labelPoint, true)).toEqual({
        kind: 'node',
        nodeId: frame.id,
      });
      handler.onPointerMove(move(labelPoint.x, labelPoint.y), makeCanvas());
      expect(h.selection.hoveredId).toBe(frame.id);
    } finally {
      handler.destroy();
      graph.destroy();
    }
    expect(handler.resolveTarget(point)).toBeNull();
  });

  it('uses native completed-click entry without editing, and navigation breaks the pair', () => {
    const graph = createStandaloneSceneGraph();
    const root = {
      ...createTestNode('frame', { transform: { width: 400, height: 400 } }),
      id: 'root',
    };
    const group = {
      ...createTestNode('group', {
        transform: { x: 20, y: 20, width: 200, height: 200 },
      }),
      id: 'group',
    };
    const child = {
      ...createTestNode('text', {
        transform: { x: 20, y: 20, width: 80, height: 60 },
      }),
      id: 'child',
    };
    graph.addNode(root);
    graph.addNode(group, root.id);
    graph.addNode(child, group.id);
    const h = makeHarness(graph);
    h.ctx.state.isEditable = () => false;
    handler.init(h.ctx);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    const point = { x: 60, y: 60 };
    const groupTarget = { kind: 'node', nodeId: 'group' } as const;
    const childTarget = { kind: 'node', nodeId: 'child' } as const;
    try {
      expect(handler.resolveClickTarget(point)).toEqual(groupTarget);
      h.ctx.state.select([groupTarget], 'preview');
      expect(handler.resolveTarget(point)).toEqual(groupTarget);
      handler.cancelClickSequence();
      expect(handler.resolveClickTarget(point)).toEqual(groupTarget);
      expect(handler.resolveClickTarget(point)).toEqual(childTarget);
      // Selection is returned to the host; this port cannot edit text or scene data.
      expect(h.ctx.state.select).toHaveBeenCalledTimes(1);
      expect(h.ctx.state.setEditingPathId).not.toHaveBeenCalled();
      expect(h.ctx.state.getEditingState().nodeId).toBeNull();
      handler.cancelClickSequence();
      expect(handler.resolveClickTarget(point, false, true)).toEqual(
        groupTarget,
      );
      expect(handler.resolveClickTarget(point, false, true)).toEqual(
        groupTarget,
      );
      handler.cancelClickSequence();
      expect(handler.resolveClickTarget(point, true)).toEqual(childTarget);
      // A label yields to content under the pointer: click its name band.
      const labelPoint = { x: 20, y: -10 };
      h.setLabelHit('root');
      expect(handler.resolveClickTarget(labelPoint)).toEqual({
        kind: 'node',
        nodeId: 'root',
      });
      expect(handler.resolveClickTarget(labelPoint)).toEqual({
        kind: 'node',
        nodeId: 'root',
      });
    } finally {
      clock.mockRestore();
      handler.destroy();
      graph.destroy();
    }
    expect(handler.resolveClickTarget(point)).toBeNull();
  });

  it('resolves native instance layers for an entered instance and primary pointing', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      transform: { x: 1000, y: 0, width: 200, height: 100 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = {
      ...createTestNode('frame', {
        transform: { width: 200, height: 100 },
        componentVariant: { coordinates: {} },
      }),
      id: 'variant',
    };
    const layerId = componentLayerId('body');
    const child = createTestNode('rect', {
      transform: { x: 20, y: 20, width: 80, height: 60 },
      componentLayer: { id: layerId },
    });
    const instance = createTestNode('frame', {
      transform: { x: 300, y: 100, width: 200, height: 100 },
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(child, variant.id);
    graph.addNode(instance);
    const h = makeHarness(graph);
    h.ctx.state.isEditable = () => false;
    h.ctx.state.getComponentIndex = () =>
      createTestComponentIndex(graph, 'page');
    handler.init(h.ctx);
    try {
      const point = { x: 350, y: 150 };
      const target = {
        kind: 'instance-layer',
        instanceId: instance.id,
        layerPath: [layerId],
      } as const;
      expect(handler.resolveTarget(point)).toEqual({
        kind: 'node',
        nodeId: instance.id,
      });
      expect(handler.resolveTarget(point, true)).toEqual(target);
      expect(handler.resolveClickTarget(point)).toEqual({
        kind: 'node',
        nodeId: instance.id,
      });
      h.selection.selectedIds.add(instance.id);
      expect(handler.resolveClickTarget(point)).toEqual(target);
      expect(handler.resolveTarget(point)).toEqual({
        kind: 'node',
        nodeId: instance.id,
      });
      h.ctx.state.getSelection = () => targetSelection([target]);
      expect(handler.resolveTarget(point)).toEqual(target);
      handler.onPointerMove(move(point.x, point.y), makeCanvas());
      expect(h.ctx.state.setHovered).toHaveBeenLastCalledWith(target);
    } finally {
      handler.destroy();
      graph.destroy();
    }
  });

  it('resolves live geometry and vacates the committed footprint without writing selection', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
    });
    graph.addNode(rect);
    const h = makeHarness(graph);
    h.ctx.state.isEditable = () => false;
    handler.init(h.ctx);
    const preview = h.ctx.localScene.forOwner('pointing-preview');
    try {
      preview.overrideNode(rect.id, { transform: { x: 300 } });
      expect(handler.resolveTarget({ x: 50, y: 50 })).toBeNull();
      expect(handler.resolveTarget({ x: 350, y: 50 })).toEqual({
        kind: 'node',
        nodeId: rect.id,
      });
      handler.onPointerMove(move(350, 50), makeCanvas());
      expect(h.selection.hoveredId).toBe(rect.id);
      expect(graph.getNode(rect.id)?.components.transform.x).toBe(0);
      expect(h.ctx.state.select).not.toHaveBeenCalled();
      preview.clear();
      expect(handler.resolveTarget({ x: 350, y: 50 })).toBeNull();
      expect(handler.resolveTarget({ x: 50, y: 50 })).toEqual({
        kind: 'node',
        nodeId: rect.id,
      });
    } finally {
      preview.clear();
      handler.destroy();
      graph.destroy();
    }
  });

  it('hovers a rectangle in Move and releases that hover when switching to Frame', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(rect);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 90), canvas);

    expect(h.selection.hoveredId).toBe(rect.id);

    h.setActiveTool('frame');
    handler.onPointerMove(move(100, 90), canvas);
    expect(h.selection.hoveredId).toBeNull();
  });

  it('hovers the empty ordinary frame body but releases it when an authored child exists', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 100), canvas);
    expect(h.selection.hoveredId).toBe(frame.id);

    graph.addNode(createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    }), frame.id);
    reconcileSpatialIndex(graph, h.ctx.spatialIndex, new Set(['__all__']));
    handler.onPointerMove(move(200, 200), canvas);
    expect(h.selection.hoveredId).toBeNull();
  });

  // Product contract: selecting a root must leave its direct child available
  // to the same hover and single click in both layout modes. Keep the assertions
  // shared; an AL-only expected parent would hide a regression, not resolve it.
  it.each(
    [0, 1, 3].flatMap((sections) =>
      [false, true].map((autoLayout) => ({
        sections,
        layout: autoLayout ? 'Auto Layout' : 'ordinary',
        autoLayout,
      })),
    ),
  )(
    'keeps $layout root children reachable under $sections Sections, without opening grandchildren',
    async ({ sections, autoLayout }) => {
      const graph = createStandaloneSceneGraph();
      let parentId: string | null = null;
      for (let level = 0; level < sections; level++) {
        const section = createTestNode('section', {
          transform: { x: 0, y: 0, width: 400, height: 400 },
        });
        graph.addNode(section, parentId);
        parentId = section.id;
      }
      const frame = createTestNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 400 },
        ...(autoLayout
          ? {
              children: {
                clipContent: false,
                flexLayout: { ...DEFAULT_FLEX_LAYOUT },
              },
            }
          : {}),
      });
      const nested = createTestNode('frame', {
        transform: { x: 20, y: 20, width: 200, height: 200 },
      });
      const child = createTestNode('rect', {
        transform: { x: 20, y: 20, width: 100, height: 100 },
      });
      const other = createTestNode('frame', {
        transform: { x: 600, y: 0, width: 100, height: 100 },
      });
      graph.addNode(frame, parentId);
      graph.addNode(nested, frame.id);
      graph.addNode(child, nested.id);
      graph.addNode(other);
      const canvas = makeCanvas();
      const startingSelections = {
        none: null,
        root: frame.id,
        other: other.id,
        nested: nested.id,
      };
      try {
        // Only the authored graph is shared. Each starting selection enters
        // the handler with its own local scene, index, input state and cache.
        for (const [mode, selected] of Object.entries(startingSelections)) {
          const h = makeHarness(graph);
          const freshHandler = new SelectionHandler();
          freshHandler.init(h.ctx);
          try {
            if (selected !== null) h.selection.selectedIds.add(selected);

            // Ordinary pointing reaches only the root's direct child.
            freshHandler.onPointerMove(move(70, 70), canvas);
            expect
              .soft(h.selection.hoveredId, `hover with ${mode} selected`)
              .toBe(nested.id);
            freshHandler.onPointerDown(down(70, 70), canvas);
            await freshHandler.onPointerUp(up(70, 70), canvas);
            expect
              .soft(h.selection.selectedIds, `click with ${mode} selected`)
              .toEqual(new Set([nested.id]));
          } finally {
            freshHandler.destroy();
          }
        }
      } finally {
        graph.destroy();
      }
    },
  );

  it('hovers an Auto Layout child and keeps the empty body selectable from each starting selection', async () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT },
      },
    });
    graph.addNode(frame);
    const child = createTestNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    });
    graph.addNode(child, frame.id);
    const other = createTestNode('rect', {
      transform: { x: 600, y: 0, width: 100, height: 100 },
    });
    graph.addNode(other);
    const canvas = makeCanvas();
    const startingSelections = { none: null, root: frame.id, other: other.id };
    try {
      for (const [mode, selected] of Object.entries(startingSelections)) {
        const h = makeHarness(graph);
        const freshHandler = new SelectionHandler();
        freshHandler.init(h.ctx);
        try {
          if (selected !== null) h.selection.selectedIds.add(selected);
          freshHandler.onPointerMove(move(200, 200), canvas);
          expect
            .soft(h.selection.hoveredId, `hover with ${mode} selected`)
            .toBe(frame.id);
          if (selected === null) {
            freshHandler.onPointerMove(move(30, 30), canvas);
            expect.soft(h.selection.hoveredId).toBe(child.id);
            freshHandler.onPointerMove(move(200, 200), canvas);
            expect.soft(h.selection.hoveredId).toBe(frame.id);
          }
          freshHandler.onPointerDown(down(200, 200), canvas);
          await freshHandler.onPointerUp(up(200, 200), canvas);
          expect
            .soft(h.selection.selectedIds, `click with ${mode} selected`)
            .toEqual(new Set([frame.id]));
        } finally {
          freshHandler.destroy();
        }
      }
    } finally {
      graph.destroy();
    }
  });

  it('hovers frame and Section labels outside their bounds and selects the empty Section body', async () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(createNode('rect', {
      transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
    }), frame.id);
    const section = createNode('section', {
      transform: { x: 600, y: 0, width: 300, height: 300, rotation: 0 },
    });
    graph.addNode(section);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setLabelHit(frame.id);
    handler.onPointerMove(move(20, -10), canvas);
    expect(h.selection.hoveredId).toBe(frame.id);

    h.setLabelHit(section.id);
    handler.onPointerMove(move(620, -10), canvas);
    expect(h.selection.hoveredId).toBe(section.id);

    h.setLabelHit(null);
    handler.onPointerMove(move(500, 150), canvas);
    expect(h.selection.hoveredId).toBeNull();

    handler.onPointerMove(move(750, 150), canvas);
    expect(h.selection.hoveredId).toBe(section.id);
    handler.onPointerDown(down(750, 150), canvas);
    await handler.onPointerUp(up(750, 150), canvas);
    expect(h.selection.selectedIds).toEqual(new Set([section.id]));
  });

  it('hovers the deep child while the primary modifier is held, as a primary-click selects', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(
      new PointerEvent('pointermove', {
        clientX: 100,
        clientY: 90,
        ...primaryFlags(),
      }),
      canvas,
    );

    expect(h.selection.hoveredId).toBe(child.id);
  });

  it('follows the primary modifier being pressed and released without moving', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();
    const key = primaryFlags().metaKey ? 'Meta' : 'Control';

    handler.onPointerMove(move(100, 90), canvas);
    expect(h.selection.hoveredId).toBe(group.id);

    h.keydown(new KeyboardEvent('keydown', { key, ...primaryFlags() }));
    expect(h.selection.hoveredId).toBe(child.id);

    h.keyup(new KeyboardEvent('keyup', { key }));
    expect(h.selection.hoveredId).toBe(group.id);
  });

  it('hovers the selected group instead of exposing its child', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.selection.selectedIds = new Set([group.id]);
    handler.onPointerMove(move(100, 90), canvas);

    expect(h.selection.hoveredId).toBe(group.id);
  });

  describe('inside a frame whose child is selected', () => {
    // Outer frame > inner frame > child; child world box (100,100)-(200,180).
    function selectedChildScene() {
      const graph = createStandaloneSceneGraph();
      const outer = createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
      });
      graph.addNode(outer);
      const inner = createNode('frame', {
        transform: { x: 50, y: 50, width: 300, height: 300, rotation: 0 },
      });
      graph.addNode(inner, outer.id);
      const child = createNode('rect', {
        transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
      });
      graph.addNode(child, inner.id);
      const h = makeHarness(graph);
      handler.init(h.ctx);
      h.selection.selectedIds = new Set([child.id]);
      return { h, inner, child, canvas: makeCanvas() };
    }

    it('follows hover from the selected child to the uncovered frame and back through a click', async () => {
      const { h, inner, child, canvas } = selectedChildScene();

      handler.onPointerMove(move(150, 140), canvas);
      expect(h.selection.hoveredId).toBe(child.id);
      handler.onPointerMove(move(300, 300), canvas);
      expect(h.selection.hoveredId).toBe(inner.id);

      handler.onPointerDown(down(150, 140), canvas);
      await handler.onPointerUp(up(150, 140), canvas);
      expect(h.selection.selectedIds).toEqual(new Set([child.id]));
    });
  });

  it('keeps hover on the group after selecting it, without opening its child', async () => {
    // Selecting a container alone does not enter its contents.
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 90), canvas);
    expect(h.selection.hoveredId).toBe(group.id);

    handler.onPointerDown(down(100, 90), canvas);
    await handler.onPointerUp(up(100, 90), canvas);

    expect(h.selection.selectedIds).toEqual(new Set([group.id]));
    expect(h.selection.hoveredId).toBe(group.id);
  });

  it('previews the parent, not the child, when the child IS the parent box', async () => {
    // Hover promises what a click delivers. For a coinciding pair the click
    // takes the parent, so the hover has to say the parent — otherwise the
    // outline is drawn in the component accent of the wrong node, and the
    // container's name never lights up for the element about to be selected.
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(frame);
    const full = createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(full, frame.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 100), canvas);
    expect(h.selection.hoveredId).toBe(frame.id);

    // The initial coincident guard selects the root; once selected, the
    // ordinary workspace rule exposes its direct child to the next click.
    handler.onPointerDown(down(100, 100), canvas);
    await handler.onPointerUp(up(100, 100), canvas);
    expect(h.selection.selectedIds).toEqual(new Set([frame.id]));
    expect(h.selection.hoveredId).toBe(full.id);
  });

  it('keeps hover and ordinary clicks on a full-size child after entering it', async () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(child, frame.id);
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();
    for (let index = 0; index < 2; index++) {
      handler.onPointerDown(down(100, 100), canvas);
      await handler.onPointerUp(up(100, 100), canvas);
    }
    expect(h.selection.selectedIds).toEqual(new Set([child.id]));
    expect(h.selection.hoveredId).toBe(child.id);
    handler.onPointerMove(move(110, 110), canvas);
    expect(h.selection.hoveredId).toBe(child.id);
    handler.onPointerDown(down(110, 110), canvas);
    await handler.onPointerUp(up(110, 110), canvas);
    expect(h.selection.selectedIds).toEqual(new Set([child.id]));
  });

  it('does the same for a Shift-click, which settles on its own path', async () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(group);
    const child = createNode('rect', {
      transform: { x: 50, y: 50, width: 100, height: 80, rotation: 0 },
    });
    graph.addNode(child, group.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(100, 90), canvas);
    expect(h.selection.hoveredId).toBe(group.id);

    handler.onPointerDown(shiftDown(100, 90), canvas);
    await handler.onPointerUp(shiftUp(100, 90), canvas);

    expect(h.selection.selectedIds).toEqual(new Set([group.id]));
    expect(h.selection.hoveredId).toBe(group.id);
  });


});

/**
 * What the pointer is OVER and what gets OUTLINED are one picture.
 *
 * The outline has always been drawn from the live gesture — the element where it
 * is being dragged to, resized to, turned to. The hit test used to be asked of
 * the committed document instead, so the two agreed only while the pointer
 * stayed inside the element's PRE-GESTURE footprint; past that the outline
 * detached from the thing it was outlining and reappeared around whatever
 * stationary element happened to lie under the cursor.
 *
 * The pointer is now asked about the same picture: the element as drawn.
 */
describe('SelectionHandler.updateHover — a gesture in flight', () => {
  let handler: SelectionHandler;

  beforeEach(() => {
    handler = new SelectionHandler();
  });

  /** Two root rects, 200 units of empty canvas between them. */
  function twoRects(order: 'a-first' | 'b-first' = 'a-first') {
    const graph = createStandaloneSceneGraph();
    const a = {
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'a',
    };
    const b = {
      ...createNode('rect', {
        transform: { x: 300, y: 0, width: 100, height: 100, rotation: 0 },
      }),
      id: 'b',
    };
    if (order === 'a-first') {
      graph.addNode(a);
      graph.addNode(b);
    } else {
      graph.addNode(b);
      graph.addNode(a);
    }
    return graph;
  }

  it('follows drag and resize presence while leaving stationary and old extents distinct', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // 'a' is being dragged 150 to the right: drawn over 150..250, committed 0..100.
    h.setPresence(dragPresence(graph, 'a', 150, 0));

    handler.onPointerMove(move(200, 50), canvas);
    expect(h.selection.hoveredId).toBe('a');

    handler.onPointerMove(move(50, 50), canvas);
    expect(h.selection.hoveredId).toBeNull();

    handler.onPointerMove(move(350, 50), canvas);
    expect(h.selection.hoveredId).toBe('b');

    // x=120 is in the resized box alone, outside the dragged and committed boxes.
    handler.onPointerMove(move(120, 50), canvas);
    expect(h.selection.hoveredId).toBeNull();

    h.setPresence(
      boxGesturePresence('resize', 'a', {
        x: 0,
        y: 0,
        width: 250,
        height: 100,
        rotation: 0,
      }),
    );
    handler.onPointerMove(move(120, 50), canvas);
    expect(h.selection.hoveredId).toBe('a');
    handler.onPointerMove(move(180, 50), canvas);
    expect(h.selection.hoveredId).toBe('a');
  });

  it('keeps the outline on the dragged element when it is dragged OVER another', () => {
    // 'a' is added last, so it is topmost — exactly what the user sees when a
    // dragged element passes over a stationary one.
    const graph = twoRects('b-first');
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(dragPresence(graph, 'a', 300, 0));

    handler.onPointerMove(move(350, 50), canvas);

    expect(h.selection.hoveredId).toBe('a');
  });

  it('follows a live ROTATE, which swings the element off its committed box', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
      }),
      id: 'a',
    });
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(
      boxGesturePresence('rotate', 'a', {
        x: 0,
        y: 0,
        width: 200,
        height: 40,
        rotation: 90,
      }),
    );

    // A turn is about the box's CENTRE, here (100, 20), so the bar stands up
    // over x 80..120, y -80..120. (100, 100) is on the turned bar and well
    // clear of the committed one; (180, 20) is squarely inside the committed
    // bar and 60 units — many allowances — from the turned one.
    handler.onPointerMove(move(100, 100), canvas);
    expect(h.selection.hoveredId).toBe('a');

    handler.onPointerMove(move(180, 20), canvas);
    expect(h.selection.hoveredId).toBeNull();
  });

  it('carries a dragged container’s child with it', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'f',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
        }),
        id: 'c',
      },
      'f',
    );
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // A top-level frame is open, so its child is the hover answer.
    h.setPresence(dragPresence(graph, 'f', 300, 0));

    // The child is drawn at 350..450; its committed place is 50..150.
    handler.onPointerMove(move(400, 100), canvas);

    expect(h.selection.hoveredId).toBe('c');
  });

  /**
   * A press is the same question as a hover and gets the same answer — hover
   * exists to promise what a click will deliver, so a press asked of the
   * committed document while the outline advertised the drawn one would break
   * that promise in the one moment the user is watching most closely.
   *
   * This one settles through the drag interaction's own grab, which is the
   * press path an ordinary click takes.
   *
   * NOTHING IN THE PRODUCT REACHES THIS TODAY, and the two press cases here say
   * so deliberately. Every producer of a gesture presence is a canvas pointer
   * gesture holding capture (`NodeDragInteraction`, `TransformInteraction`,
   * `CornerRadiusInteraction`, `CreationHandler`) — the property panel's live
   * edit runs on `LocalScene`, not presence — so a press ARRIVING while one is
   * in flight needs a second pointer. They are pinned anyway because the
   * alternative is worse than an unexercised path: leaving the press on the
   * committed picture while hover reads the drawn one is a handler that answers
   * one question two ways, which is the fault this suite exists about.
   */
  it('takes a press on the dragged element where it is drawn', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(dragPresence(graph, 'a', 150, 0));

    handler.onPointerDown(down(200, 50), canvas);

    expect(h.selection.selectedIds).toEqual(new Set(['a']));
  });

  /**
   * ...and so does the handler's OWN grab: the primary modifier selects the
   * child under the pointer, where the drill would give the group.
   */
  it('lets the primary modifier reach inside a dragged GROUP, where the group is drawn', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('group', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'g',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 50, y: 50, width: 100, height: 100, rotation: 0 },
        }),
        id: 'c',
      },
      'g',
    );
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setPresence(dragPresence(graph, 'g', 300, 0));

    // The child is drawn at 350..450; its committed place is 50..150. A plain
    // press there would take the group; the primary modifier asks for the child.
    handler.onPointerDown(primaryDown(400, 100), canvas);

    expect(h.selection.selectedIds).toEqual(new Set(['c']));
  });

  it('answers exactly as before when no gesture is in flight', () => {
    const graph = twoRects();
    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    handler.onPointerMove(move(50, 50), canvas);
    expect(h.selection.hoveredId).toBe('a');

    handler.onPointerMove(move(200, 50), canvas);
    expect(h.selection.hoveredId).toBeNull();

    handler.onPointerMove(move(350, 50), canvas);
    expect(h.selection.hoveredId).toBe('b');
  });
});

describe('SelectionHandler.onPointerDown — label-click short-circuit', () => {
  let handler: SelectionHandler;

  beforeEach(() => {
    handler = new SelectionHandler();
  });

  function down(
    clientX: number,
    clientY: number,
    opts: { shiftKey?: boolean } = {},
  ): PointerEvent {
    return new PointerEvent('pointerdown', {
      clientX,
      clientY,
      shiftKey: opts.shiftKey ?? false,
      pointerType: 'mouse',
      button: 0,
      pointerId: 1,
    });
  }

  it('selects the container when its label is hit, regardless of drill scope', () => {
    // Top-level frame with a child. Body-click would normally drill to the
    // child or clear selection; the label-hit short-circuit must win.
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(
      createNode('rect', {
        transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
      }),
      frame.id,
    );

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    // Cursor over the label band above the frame body. The exact coordinates
    // don't matter — the label fake returns `frame.id` for any input.
    h.setLabelHit(frame.id);
    handler.onPointerDown(down(20, -10), canvas);

    expect(h.selection.selectedIds.has(frame.id)).toBe(true);
  });

  it('toggles the container when the label is shift-clicked + released without drag', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(createTestNode('rect'), frame.id);

    const h = makeHarness(graph);
    handler.init(h.ctx);
    const canvas = makeCanvas();

    h.setLabelHit(frame.id);
    handler.onPointerDown(down(20, -10, { shiftKey: true }), canvas);

    // Shift-label-click defers to pointerup like a body shift-click.
    expect(h.selection.selectedIds.has(frame.id)).toBe(false);

    handler.onPointerUp(
      new PointerEvent('pointerup', {
        clientX: 20,
        clientY: -10,
        shiftKey: true,
        pointerType: 'mouse',
        button: 0,
        pointerId: 1,
      }),
      canvas,
    );

    expect(h.selection.selectedIds.has(frame.id)).toBe(true);
  });
});

describe('SelectionHandler hover during a live Auto Layout edit', () => {
  function layoutFixture() {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 200, height: 80 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 20 },
        },
      },
    });
    graph.addNode(frame);
    graph.addNode(
      createTestNode('rect', {
        transform: { x: 0, y: 0, width: 40, height: 40 },
      }),
      frame.id,
    );
    const child = createTestNode('rect', {
      transform: { x: 60, y: 0, width: 40, height: 40 },
    });
    graph.addNode(child, frame.id);
    const h = makeHarness(graph);
    h.ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const canvas = makeCanvas();
    return { graph, frame, child, h, handler, canvas };
  }

  it('reveals a gap 40 ms after entry despite motion within that gap', () => {
    vi.useFakeTimers();
    const { handler, canvas } = layoutFixture();
    try {
      handler.onPointerMove(move(50, 20), canvas);
      expect(handler.autoLayoutPointer?.target?.handle.id).toMatch(/^gap:/);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(20);
      handler.onPointerMove(move(51, 20), canvas);
      expect(handler.autoLayoutPointer?.target?.handle.id).toMatch(/^gap:/);
      vi.advanceTimersByTime(19);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(1);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toMatch(
        /^gap:/,
      );
      handler.onPointerMove(move(51, 20), canvas);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toMatch(
        /^gap:/,
      );
      handler.onPointerMove(move(80, 20), canvas);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      handler.onPointerMove(move(50, 20), canvas);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(40);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toMatch(
        /^gap:/,
      );
    } finally {
      handler.destroy();
      vi.useRealTimers();
    }
  });

  it('does not re-reveal hover spacing during an active gap drag', () => {
    vi.useFakeTimers();
    const { handler, canvas } = layoutFixture();
    try {
      handler.onPointerMove(move(50, 20), canvas);
      vi.advanceTimersByTime(40);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toMatch(
        /^gap:/,
      );

      handler.onPointerDown(down(50, 20), canvas);
      expect(handler.autoLayoutPointer?.activeHit?.handle.id).toMatch(/^gap:/);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      handler.onPointerMove(move(52, 20), canvas);
      vi.advanceTimersByTime(40);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
    } finally {
      handler.destroy();
      vi.useRealTimers();
    }
  });

  it.each(['pointerup', 'pointercancel'] as const)(
    're-reveals the hovered gap after a drag ends by %s without further movement',
    async (type) => {
      vi.useFakeTimers();
      const { handler, canvas } = layoutFixture();
      try {
        handler.onPointerMove(move(50, 20), canvas);
        vi.advanceTimersByTime(40);
        handler.onPointerDown(down(50, 20), canvas);
        handler.onPointerMove(move(54, 20), canvas);
        expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
        await handler.onPointerUp(
          new PointerEvent(type, { clientX: 54, clientY: 20, button: 0 }),
          canvas,
        );
        expect(handler.autoLayoutPointer?.activeHit).toBeNull();
        vi.advanceTimersByTime(40);
        expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toMatch(
          /^gap:/,
        );
      } finally {
        handler.destroy();
        vi.useRealTimers();
      }
    },
  );

  it('moves the child hover target with a gap preview and vacates its old footprint', () => {
    const { graph, frame, child, h, handler, canvas } = layoutFixture();
    h.ctx.state.select([{ kind: 'node', nodeId: child.id }]);
    const session = new LayoutLiveEditSession({
      state: h.ctx.state,
      localScene: h.ctx.localScene,
    });
    try {
      // Stay off the 40px child's overlapping corner-radius targets.
      handler.onPointerMove(move(80, 10), canvas);
      expect(h.selection.hoveredId).toBe(child.id);
      session.begin();
      session.preview([
        {
          kind: 'set-property',
          target: { kind: 'node', nodeId: frame.id },
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'distribution', 'gap'],
          },
          value: 80,
        },
      ]);
      expect(
        h.ctx.localScene.getEffectiveNode(child.id)?.components.transform.x,
      ).toBe(120);
      expect(graph.getNode(child.id)?.components.transform.x).toBe(60);
      handler.onPointerMove(move(80, 10), canvas);
      expect
        .soft(h.selection.hoveredId, 'vacated child footprint reveals AL frame')
        .toBe(frame.id);
      handler.onPointerMove(move(140, 10), canvas);
      expect
        .soft(h.selection.hoveredId, 'drawn child footprint')
        .toBe(child.id);
      h.ctx.state.clearSelection();
      handler.onPointerDown(down(140, 10), canvas);
      expect(h.selection.selectedIds).toEqual(new Set([child.id]));
    } finally {
      handler.destroy();
      session.cancel();
    }
  });
  it('updates the spacing preview without hovering another element during the edit', () => {
    const { child, h, handler, canvas } = layoutFixture();
    try {
      handler.onPointerDown(down(50, 20), canvas);
      handler.onPointerMove(move(90, 20), canvas);
      expect(
        h.ctx.localScene.getEffectiveNode(child.id)?.components.transform.x,
      ).toBe(100);
      expect(h.selection.hoveredId).toBeNull();
    } finally {
      handler.destroy();
    }
  });

  it('finds descendants carried by a local ancestor override without scanning the scene or selecting ghosts', () => {
    const { graph, frame, child, h, handler, canvas } = layoutFixture();
    h.ctx.state.select([{ kind: 'node', nodeId: child.id }]);
    const preview = h.ctx.localScene.forOwner('ancestor-preview');
    preview.overrideNode(frame.id, { transform: { x: 300 } });
    preview.addGhost(
      {
        ...createTestNode('rect', {
          transform: { x: 550, y: 0, width: 40, height: 40 },
        }),
        id: 'preview-ghost',
      },
      null,
    );
    const sceneScan = vi.spyOn(graph, 'getAllNodes');
    const overlayScan = vi.spyOn(h.ctx.localScene, 'getEffectiveNodes');
    const overlayMap = vi.spyOn(h.ctx.localScene, 'getEffectiveNodeMap');
    try {
      handler.onPointerMove(move(80, 20), canvas);
      expect(h.selection.hoveredId).toBeNull();
      handler.onPointerMove(move(380, 10), canvas);
      expect(h.selection.hoveredId).toBe(child.id);
      handler.onPointerMove(move(570, 20), canvas);
      expect(h.selection.hoveredId).toBeNull();
      handler.onPointerDown(primaryDown(570, 20), canvas);
      expect(h.selection.selectedIds.has('preview-ghost')).toBe(false);
      expect(sceneScan).not.toHaveBeenCalled();
      expect(overlayScan).not.toHaveBeenCalled();
      expect(overlayMap).not.toHaveBeenCalled();
    } finally {
      handler.destroy();
      preview.clear();
      sceneScan.mockRestore();
      overlayScan.mockRestore();
    }
  });
});

describe('SelectionHandler Auto Layout pointer', () => {
  it('tracks spacing in a selected frame, but skips layout outside its bounds', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    graph.addNode(frame);
    const h = makeHarness(graph);
    h.ctx.localScene = new LocalScene(graph);
    h.ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
    const repaint = vi.spyOn(h.ctx, 'requestRender');
    const solve = vi.spyOn(flexLayout, 'resolveFlexLayout');
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const canvas = makeCanvas();
    handler.onPointerMove(move(120, 60), canvas);
    expect(h.selection.hoveredId).toBe(frame.id);
    repaint.mockClear();
    handler.onPointerMove(move(120, 5), canvas);
    // The padding control owns this point, so it must not advertise a body click.
    expect(h.selection.hoveredId).toBeNull();
    expect(solve).toHaveBeenCalled();
    expect(handler.autoLayoutPointer?.target?.handle.id).toBe('padding:top');
    expect(repaint).toHaveBeenCalled();
    solve.mockClear();
    handler.onPointerMove(move(300, 60), canvas);
    expect(solve).not.toHaveBeenCalled();
    solve.mockRestore();
    repaint.mockClear();
    handler.clearAutoLayoutPointer();
    expect(handler.autoLayoutPointer).toBeNull();
    expect(repaint).toHaveBeenCalled();
  });

  it('restarts the 40 ms reveal when the pointer changes padding sides or leaves a band', () => {
    vi.useFakeTimers();
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    graph.addNode(frame);
    const h = makeHarness(graph);
    h.ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const canvas = makeCanvas();
    try {
      handler.onPointerMove(move(120, 5), canvas);
      vi.advanceTimersByTime(20);
      handler.onPointerMove(move(5, 60), canvas);
      expect(handler.autoLayoutPointer?.target?.handle.id).toBe('padding:left');
      vi.advanceTimersByTime(20);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(20);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:left',
      );

      handler.onPointerMove(move(120, 60), canvas);
      expect(handler.autoLayoutPointer?.target).toBeNull();
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(20);
      handler.onPointerMove(move(120, 5), canvas);
      vi.advanceTimersByTime(20);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(20);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );

      handler.onPointerMove(move(120, 60), canvas);
      handler.onPointerMove(move(120, 5), canvas);
      vi.advanceTimersByTime(20);
      handler.onPointerMove(move(120, 60), canvas);
      vi.advanceTimersByTime(20);
      handler.onPointerMove(move(120, 5), canvas);
      vi.advanceTimersByTime(20);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(20);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );
    } finally {
      handler.destroy();
      vi.useRealTimers();
    }
  });

  it('reveals padding after 40 ms within one side and keeps it visible there', () => {
    vi.useFakeTimers();
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    graph.addNode(frame);
    const h = makeHarness(graph);
    h.ctx.localScene = new LocalScene(graph);
    h.ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const canvas = makeCanvas();
    try {
      handler.onPointerMove(move(120, 5), canvas);
      expect(handler.autoLayoutPointer?.target?.handle.id).toBe('padding:top');
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(20);
      handler.onPointerMove(move(121, 5), canvas);
      vi.advanceTimersByTime(19);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(1);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );

      h.setActiveTool('frame');
      handler.onPointerMove(move(120, 5), canvas);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      h.setActiveTool('move');
      handler.onPointerMove(move(120, 5), canvas);
      vi.advanceTimersByTime(39);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(1);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );

      h.ctx.state.getViewport = () => ({ x: 1, y: 0, scale: 1 });
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      handler.onPointerMove(move(120, 5), canvas);
      vi.advanceTimersByTime(40);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );

      handler.onPointerMove(move(122, 5), canvas);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );
      handler.onPointerMove(move(5, 60), canvas);
      expect(handler.autoLayoutPointer?.target?.handle.id).toBe('padding:left');
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(40);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:left',
      );
      handler.onPointerMove(move(120, 60), canvas);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      handler.onPointerMove(move(120, 5), canvas);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(40);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );
    } finally {
      handler.destroy();
      vi.useRealTimers();
    }
  });

  it('cancels the spacing reveal on pointer leave and selection changes', () => {
    vi.useFakeTimers();
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    graph.addNode(frame);
    const h = makeHarness(graph);
    h.ctx.localScene = new LocalScene(graph);
    h.ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
    const handler = new SelectionHandler();
    handler.init(h.ctx);
    const canvas = makeCanvas();
    try {
      handler.onPointerMove(move(120, 5), canvas);
      vi.advanceTimersByTime(20);
      handler.clearAutoLayoutPointer();
      vi.advanceTimersByTime(40);
      expect(handler.autoLayoutPointer).toBeNull();

      handler.onPointerMove(move(120, 5), canvas);
      vi.advanceTimersByTime(40);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );
      h.ctx.state.clearSelection();
      handler.onPointerMove(move(120, 5), canvas);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      h.ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
      handler.onPointerMove(move(120, 5), canvas);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(39);
      expect(handler.autoLayoutPointer?.visualTarget).toBeNull();
      vi.advanceTimersByTime(1);
      expect(handler.autoLayoutPointer?.visualTarget?.handle.id).toBe(
        'padding:top',
      );
    } finally {
      handler.destroy();
      vi.useRealTimers();
    }
  });
});

it('reprojects the stationary Auto Layout pointer after a viewport change', () => {
  const graph = createStandaloneSceneGraph();
  const h = makeHarness(graph);
  const handler = new SelectionHandler();
  handler.init(h.ctx);
  handler.onPointerMove(move(120, 60), makeCanvas());
  h.ctx.state.getViewport = () => ({ x: 20, y: 10, scale: 2 });
  expect(handler.autoLayoutPointer?.worldPoint).toEqual({ x: 50, y: 25 });
});

describe('ordinary root frame entry', () => {
  const fixtures = [0, 1, 3].flatMap((sections) => [
    { sections, sectionSelected: false, selections: ['none', 'root'] },
    ...(sections > 0
      ? [{
          sections,
          sectionSelected: true,
          selections: sections > 1
            ? ['outer-section', 'inner-section']
            : ['outer-section'],
        }]
      : []),
  ]);

  it.each(fixtures)(
    'hovers and selects B through $sections Sections, then requires a completed second click for C (Section selected: $sectionSelected)',
    async ({ sections, sectionSelected, selections }) => {
      const graph = createStandaloneSceneGraph();
      let parentId: string | null = null;
      const sectionIds: string[] = [];
      for (let i = 0; i < sections; i++) {
        const section = createNode('section', {
          transform: { x: 0, y: 0, width: 800, height: 600, rotation: 0 },
        });
        graph.addNode(section, parentId);
        parentId = section.id;
        sectionIds.push(section.id);
      }
      const a = createNode('frame', {
        transform: { x: 50, y: 50, width: 400, height: 400, rotation: 0 },
      });
      const b = createNode('frame', {
        transform: { x: 60, y: 60, width: 200, height: 200, rotation: 0 },
      });
      const c = createNode(sectionSelected ? 'rect' : 'frame', {
        transform: { x: 40, y: 40, width: 60, height: 60, rotation: 0 },
      });
      graph.addNode(a, parentId);
      graph.addNode(b, a.id);
      graph.addNode(c, b.id);
      const canvas = makeCanvas();
      try {
        for (const selected of selections) {
          const h = makeHarness(graph);
          if (selected === 'root') h.selection.selectedIds.add(a.id);
          if (selected === 'outer-section' && sectionIds[0])
            h.selection.selectedIds.add(sectionIds[0]);
          if (selected === 'inner-section' && parentId)
            h.selection.selectedIds.add(parentId);
          const handler = new SelectionHandler();
          handler.init(h.ctx);
          try {
            if (sectionSelected) {
              handler.onPointerMove(move(80, 80), canvas);
              expect.soft(h.selection.hoveredId, selected).toBeNull();
            }
            handler.onPointerMove(move(180, 180), canvas);
            expect.soft(h.selection.hoveredId, selected).toBe(b.id);
            handler.onPointerDown(down(180, 180), canvas);
            await handler.onPointerUp(up(180, 180), canvas);
            expect.soft(h.selection.selectedIds, selected).toEqual(new Set([b.id]));
            handler.onPointerMove(move(180, 180), canvas);
            expect.soft(h.selection.hoveredId, selected).toBe(b.id);
            handler.onPointerDown(down(180, 180), canvas);
            expect.soft(h.selection.selectedIds, selected).toEqual(new Set([b.id]));
            await handler.onPointerUp(up(180, 180), canvas);
            expect.soft(h.selection.selectedIds, selected).toEqual(new Set([c.id]));
          } finally {
            handler.destroy();
          }
        }
      } finally {
        graph.destroy();
      }
    },
  );
});

it('does not make a coincident Section an entry barrier for its frame', async () => {
  const graph = createStandaloneSceneGraph();
  const box = { x: 0, y: 0, width: 200, height: 200, rotation: 0 };
  const section = createNode('section', { transform: box });
  const frame = createNode('frame', { transform: box });
  graph.addNode(section);
  graph.addNode(frame, section.id);
  const h = makeHarness(graph);
  const handler = new SelectionHandler();
  handler.init(h.ctx);
  const canvas = makeCanvas();
  try {
    handler.onPointerMove(move(100, 100), canvas);
    expect(h.selection.hoveredId).toBe(frame.id);
    handler.onPointerDown(down(100, 100), canvas);
    await handler.onPointerUp(up(100, 100), canvas);
    expect(h.selection.selectedIds).toEqual(new Set([frame.id]));
  } finally {
    handler.destroy();
    graph.destroy();
  }
});
