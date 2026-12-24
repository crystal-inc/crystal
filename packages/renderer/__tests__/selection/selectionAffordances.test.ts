import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { EditTargetContext } from '@repo/engine/nodes';
import {
  componentLayerId,
  nodeSceneTarget,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { WorldTransformCache } from '@repo/engine/geometry';
import {
  CREATION_SELECTION_VISIBILITY,
  resolveSelectionAffordances,
  selectionVisibilityFromCapabilities,
} from '../../src/selection/selectionAffordances';
import { collectSelectionChrome } from '../../src/render-core/chrome/collectSelectionChrome';
import { collectCornerHandlesChrome } from '../../src/render-core/chrome/collectCornerHandlesChrome';
import { resolvedTargetCornerHandlesChrome } from '../../src/render-core/chrome/collectResolvedTargetChrome';
import {
  buildCornerRadiusHitHandles,
  buildResolvedCornerRadiusHitHandles,
  buildSelectionHitGeometry,
} from '../../src/interactions/helpers/selectionHitGeometry';
import {
  projectCornerRadiusControls,
  projectResolvedCornerRadiusControls,
  projectSelectionHandleControls,
} from '../../src/accessibility/contextualControls';

const rect = createNode('rect', {
  transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
});

function nodeTarget(): EditTargetContext {
  return { target: nodeSceneTarget(rect.id), node: rect };
}

function instanceLayerTarget(): EditTargetContext {
  return {
    target: {
      kind: 'instance-layer',
      instanceId: 'instance-1',
      layerPath: [componentLayerId('layer-1')],
    },
    node: rect,
  };
}

describe('resolveSelectionAffordances', () => {
  it('gates creation and visibility without changing domain editability', () => {
    expect(CREATION_SELECTION_VISIBILITY).toEqual({
      outline: true,
      resize: true,
      rotation: false,
      cornerRadius: false,
      sizeBadge: true,
    });

    const result = resolveSelectionAffordances({
      targets: [nodeTarget()],
      visibility: { resize: false, sizeBadge: false },
    });

    expect(result.resize).toMatchObject({ enabled: true, visible: false });
    expect(result.sizeBadge).toEqual({ enabled: true, visible: false });
    expect(result.rotation).toEqual({ enabled: true, visible: true });

    expect(
      selectionVisibilityFromCapabilities({ resize: false, rotate: false }),
    ).toEqual({ resize: false, rotation: false });
  });
  it('keeps ordinary node controls enabled and visible', () => {
    const result = resolveSelectionAffordances({ targets: [nodeTarget()] });

    expect(result).toMatchObject({
      outline: { enabled: true, visible: true },
      resize: { enabled: true, visible: true, handleMask: 255 },
      rotation: { enabled: true, visible: true },
      cornerRadius: { enabled: true, visible: true },
      sizeBadge: { enabled: true, visible: true },
    });
  });

  it('keeps an instance layer outlined and corner-editable across drawing, hit testing and accessibility', () => {
    const result = resolveSelectionAffordances({
      targets: [instanceLayerTarget()],
    });

    expect(result).toMatchObject({
      outline: { enabled: true, visible: true },
      resize: { enabled: false, visible: false },
      rotation: { enabled: false, visible: false },
      cornerRadius: { enabled: true, visible: true },
      sizeBadge: { enabled: true, visible: false },
    });

    const target = instanceLayerTarget().target;
    const resolved: ResolvedSceneTarget = {
      target,
      node: rect,
      sourceNode: rect,
      rootInstance: undefined,
      layerPath: target.kind === 'instance-layer' ? target.layerPath : [],
      parentTarget: null,
      worldAffine: { a: 1, b: 0, c: 0, d: 1, tx: 40, ty: 30 },
      clipChain: [],
    };
    const viewport = { x: 0, y: 0, scale: 1 };

    expect(
      resolvedTargetCornerHandlesChrome(resolved, viewport.scale),
    ).not.toBeNull();
    expect(
      buildResolvedCornerRadiusHitHandles(resolved, viewport),
    ).toHaveLength(4);
    expect(
      projectResolvedCornerRadiusControls(resolved, viewport, 8),
    ).toHaveLength(4);
  });

  it('intersects capabilities for a mixed ordinary and instance-layer selection', () => {
    const targets = [nodeTarget(), instanceLayerTarget()];
    const result = resolveSelectionAffordances({ targets });

    expect(result.resize).toMatchObject({ enabled: false, visible: false });
    expect(result.rotation).toEqual({ enabled: false, visible: false });
    expect(result.cornerRadius).toEqual({ enabled: true, visible: true });

    const graph = createStandaloneSceneGraph();
    graph.addNode(rect);
    const selectedIds = new Set([rect.id]);
    const presence = {
      getLocalPresence: () => null,
      getRemotePresences: () => new Map(),
      setLocalPresence: () => undefined,
      subscribe: () => () => undefined,
    } as never;
    const worldTransformCache = new WorldTransformCache();
    const viewport = { x: 0, y: 0, scale: 1 };

    const drawing = collectSelectionChrome({
      viewportScale: 1,
      selectionColor: 0x1336c4ff,
      selectedIds,
      dropTargetFrameId: null,
      graph,
      presence,
      worldTransformCache,
      targetContexts: targets,
    });
    const hit = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence,
      worldTransformCache,
      viewport,
      editingNodeId: null,
      hoveredId: null,
      targetContexts: targets,
    });
    const accessibility = projectSelectionHandleControls(
      graph,
      rect.id,
      viewport,
      8,
      undefined,
      targets,
    );

    expect(drawing.selection[0]!.showHandles).toBe(false);
    expect(drawing.sizeBadges).toEqual([]);
    expect(hit.handles).toEqual([]);
    expect(hit.corners).toEqual([]);
    expect(accessibility).toEqual([]);
  });

  it('hides the controls of a layer inside a locked frame, which the Layers panel can still select', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      }),
      id: 'parent',
    });
    const locked = { ...rect, id: 'locked', parentId: 'parent' };
    graph.addNode(locked, 'parent');
    graph.updateComponent('parent', 'appearance', { locked: true });
    const selectedIds = new Set([locked.id]);
    const presence = {
      getLocalPresence: () => null,
      getRemotePresences: () => new Map(),
      setLocalPresence: () => undefined,
      subscribe: () => () => undefined,
    } as never;
    const worldTransformCache = new WorldTransformCache();

    const drawing = collectSelectionChrome({
      viewportScale: 1,
      selectionColor: 0x1336c4ff,
      selectedIds,
      dropTargetFrameId: null,
      graph,
      presence,
      worldTransformCache,
    });
    const hit = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence,
      worldTransformCache,
      viewport: { x: 0, y: 0, scale: 1 },
      editingNodeId: null,
      hoveredId: null,
    });
    const accessibility = projectSelectionHandleControls(
      graph,
      locked.id,
      { x: 0, y: 0, scale: 1 },
      8,
    );
    const drawnCorners = collectCornerHandlesChrome({
      selectedIds,
      transformActive: false,
      scale: 1,
      graph,
      presence,
      worldTransformCache,
    });
    const hitCorners = buildCornerRadiusHitHandles({
      selectedIds,
      graph,
      presence,
      worldTransformCache,
      viewport: { x: 0, y: 0, scale: 1 },
    });
    const accessibleCorners = projectCornerRadiusControls(
      graph,
      locked.id,
      { x: 0, y: 0, scale: 1 },
      8,
    );

    expect(drawing.selection).toHaveLength(1);
    expect(drawing.selection[0]!.showHandles).toBe(false);
    expect(drawing.sizeBadges).toHaveLength(1);
    expect(hit.handles).toEqual([]);
    expect(hit.corners).toEqual([]);
    expect(accessibility).toEqual([]);
    expect(drawnCorners).toBeNull();
    expect(hitCorners).toEqual([]);
    expect(accessibleCorners).toEqual([]);
  });

  it('hides locked and text-edit controls consistently across drawing, hit testing and accessibility', () => {
    const graph = createStandaloneSceneGraph();
    const locked = { ...rect, id: 'locked' };
    graph.addNode(locked);
    graph.updateComponent(locked.id, 'appearance', { locked: true });
    const selectedIds = new Set([locked.id]);
    const presence = {
      getLocalPresence: () => null,
      getRemotePresences: () => new Map(),
      setLocalPresence: () => undefined,
      subscribe: () => () => undefined,
    } as never;
    const worldTransformCache = new WorldTransformCache();

    const drawing = collectSelectionChrome({
      viewportScale: 1,
      selectionColor: 0x1336c4ff,
      selectedIds,
      dropTargetFrameId: null,
      graph,
      presence,
      worldTransformCache,
    });
    const hit = buildSelectionHitGeometry({
      selectedIds,
      graph,
      presence,
      worldTransformCache,
      viewport: { x: 0, y: 0, scale: 1 },
      editingNodeId: null,
      hoveredId: null,
    });
    const accessibility = projectSelectionHandleControls(
      graph,
      locked.id,
      { x: 0, y: 0, scale: 1 },
      8,
    );
    const drawnCorners = collectCornerHandlesChrome({
      selectedIds,
      transformActive: false,
      scale: 1,
      graph,
      presence,
      worldTransformCache,
    });
    const hitCorners = buildCornerRadiusHitHandles({
      selectedIds,
      graph,
      presence,
      worldTransformCache,
      viewport: { x: 0, y: 0, scale: 1 },
    });
    const accessibleCorners = projectCornerRadiusControls(
      graph,
      locked.id,
      { x: 0, y: 0, scale: 1 },
      8,
    );

    expect(drawing.selection).toHaveLength(1);
    expect(drawing.selection[0]!.showHandles).toBe(false);
    expect(drawing.sizeBadges).toHaveLength(1);
    expect(hit.handles).toEqual([]);
    expect(hit.corners).toEqual([]);
    expect(accessibility).toEqual([]);
    expect(drawnCorners).toBeNull();
    expect(hitCorners).toEqual([]);
    expect(accessibleCorners).toEqual([]);

    {
      const viewport = { x: 0, y: 0, scale: 1 };
      const text = {
        ...createNode('text', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
        id: 'text',
      };
      graph.addNode(text);
      const selectedIds = new Set([text.id]);

      const drawing = collectSelectionChrome({
        viewportScale: 1,
        selectionColor: 0x1336c4ff,
        selectedIds,
        dropTargetFrameId: null,
        graph,
        presence,
        worldTransformCache,
        editingNodeId: text.id,
      });
      const hit = buildSelectionHitGeometry({
        selectedIds,
        graph,
        presence,
        worldTransformCache,
        viewport,
        editingNodeId: text.id,
        hoveredId: null,
      });
      const accessibility = projectSelectionHandleControls(
        graph,
        text.id,
        viewport,
        8,
        { isSelected: true, isHovered: false, isEditing: true },
      );

      expect(drawing.selection[0]!.showHandles).toBe(false);
      expect(hit.handles).toEqual([]);
      expect(hit.corners).toHaveLength(4);
      expect(
        accessibility.filter(({ kind }) => kind === 'resize-handle'),
      ).toEqual([]);
      expect(
        accessibility.filter(({ kind }) => kind === 'rotation-handle'),
      ).toHaveLength(4);
    }
  });
});
