import { expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, createInstanceNode } from '@repo/engine/nodes';
import {
  LocalScene,
  nodeSceneTarget,
  resolveSceneTarget,
} from '@repo/engine/scene';
import {
  canonicalLinearSegment,
  mapAffinePoint,
  nodeWorldAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import { DeltaSerializerV2 } from '../../src/render-core/delta/DeltaSerializerV2';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
} from '../render-core/delta/_deltaDecodeV2';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { uniformValue } from '@repo/shared';
import type { GesturePresence } from '../../src/core/PresenceProvider';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { nodeSelection } from '../_sceneSelection';
import { testCanvasStateProvider } from './_testCanvasStateProvider';
import { LinearSegmentEndpointInteraction } from '../../src/interactions/gestures/LinearSegmentEndpointInteraction';
import { TransformInteraction } from '../../src/interactions/gestures/TransformInteraction';
import {
  materializeSceneGeometry,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { presenceSceneGraph } from '../../src/rendering/helpers/presenceSceneGraph';
import { CornerRadiusInteraction } from '../../src/interactions/gestures/CornerRadiusInteraction';
import {
  buildCornerRadiusHitHandles,
  buildSelectionHitGeometry,
} from '../../src/interactions/helpers/selectionHitGeometry';

function fixture(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
) {
  let current: GesturePresence | null = null;
  const localScene = new LocalScene(graph);
  const presence = {
    subscribe: () => () => {},
    setLocalKey: () => {},
    setSharedKey: () => {},
    getKeyedPresences: () => new Map(),
    subscribeKeyed: () => () => {},
    getRemotePresences: () => new Map(),
    getLocalPresence: () => current,
    setLocalPresence: (value: GesturePresence | null) => {
      current = value;
    },
  };
  const state = testCanvasStateProvider(graph, {
    getGraph: () => graph,
    getSelection: () => nodeSelection(new Set([id])),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    getEditingState: () => ({ nodeId: null }),
    commit: async (_label: string, apply: (value: typeof graph) => void) =>
      apply(graph),
    commitEphemeral: (apply: () => void) => apply(),
  });
  const context = {
    state,
    localScene,
    presence,
    worldTransformCache: new WorldTransformCache(),
    keyboard: { onKeydown: () => () => {}, onKeyup: () => () => {} },
    requestRender: () => {},
    getPlugin: () => undefined,
  } as unknown as SharedEngineContext;
  return {
    context,
    state,
    localScene,
    presence,
    drawn: () =>
      presenceSceneGraph(
        effectiveSceneGraph(graph, localScene),
        context.worldTransformCache,
        current,
        graph,
      ),
  };
}
const dirty = () => ({
  isEmpty: true,
  nodes: new Set<string>(),
  nodeTouches: new Map(),
  viewport: false,
  selection: false,
  background: false,
  cursor: false,
  editing: false,
  tokens: false,
  presence: false,
});

it.each([
  ['line', false],
  ['arrow', false],
  ['line', true],
  ['arrow', true],
] as const)(
  'previews dependent geometry during a %s endpoint drag (auto layout: %s)',
  async (kind, autoLayout) => {
    const graph = createStandaloneSceneGraph();
    const group = createNode(autoLayout ? 'frame' : 'group', {
      transform: { x: 100, y: 200, width: 100, height: 1 },
      ...(autoLayout && {
        children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
      }),
    });
    const segment = canonicalLinearSegment({ x: 0, y: 0 }, { x: 100, y: 0 });
    const line = createNode(kind, {
      transform: segment.transform,
      points: { points: segment.points },
    });
    graph.addNode(group);
    graph.addNode(line, group.id);
    const sibling = createNode('rect', {
      transform: { width: 20, height: 20 },
    });
    if (autoLayout) graph.addNode(sibling, group.id);
    materializeSceneGeometry(graph, [group.id]);
    const f = fixture(graph, line.id);
    const system = new SceneGeometrySystem();
    system.init(f.context);
    system.update(dirty());
    const matrix = nodeWorldAffine(graph, line.id);
    const points = segment.points.map(([x, y]) =>
      mapAffinePoint(matrix, { x, y }),
    );
    const interaction = new LinearSegmentEndpointInteraction(f.context);
    try {
      expect(interaction.begin(1, [points[0]!, points[1]!], points[1]!)).toBe(
        true,
      );
      interaction.move({ x: points[1]!.x + 100, y: points[1]!.y }, false);
      system.update({ ...dirty(), isEmpty: false, presence: true });
      const previewWidth = f.drawn().getNode(group.id)!.components.transform
        .width;
      if (autoLayout)
        expect(f.drawn().getNode(sibling.id)!.components.transform.x).toBe(220);
      await interaction.finish(false);
      materializeSceneGeometry(graph, [line.id]);
      expect(graph.getNode(group.id)!.components.transform.width).toBeCloseTo(
        autoLayout ? 250 : 200,
        8,
      );
      expect(previewWidth).toBeCloseTo(autoLayout ? 250 : 200, 8);
    } finally {
      interaction.cancel();
      system.destroy();
      graph.destroy();
    }
  },
);

it.each(['pointerup', 'pointercancel'])(
  'previews fixed text wrapping before %s and cleans up semantic state',
  async (terminal) => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 10, y: 20, width: 200, height: 40 },
    });
    text.components.text!.autoResize = 'auto-width';
    graph.addNode(text);
    const f = fixture(graph, text.id);
    const hit = buildSelectionHitGeometry({
      selectedIds: new Set([text.id]),
      graph,
      presence: f.presence,
      worldTransformCache: f.context.worldTransformCache,
      viewport: { x: 0, y: 0, scale: 1 },
      editingNodeId: null,
      hoveredId: null,
    });
    const handle = hit.handles.find((value) => value.position === 'e')!;
    const start = { x: handle.screenX, y: handle.screenY };
    const end = { x: start.x - 100, y: start.y };
    const ptr = (type: string, point: typeof start) =>
      ({
        type,
        clientX: point.x,
        clientY: point.y,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        ctrlKey: false,
      }) as unknown as PointerEvent;
    const interaction = new TransformInteraction(f.context);
    const serializer = new DeltaSerializerV2(graph, f.localScene);
    const native = new DecodedPoolV2();
    applyDeltaV2ToPool(native, serializer.serializeBulk());
    try {
      expect(
        interaction.onPointerDown(ptr('pointerdown', start), start, {
          left: 0,
          top: 0,
        } as DOMRect),
      ).toBe(true);
      // Successive samples must read the source, never their own fixed-mode preview.
      let firstPreviewRevision: number | null = null;
      for (const dx of [-100, -120, -80]) {
        const sample = { x: start.x + dx, y: start.y };
        interaction.onPointerMove(ptr('pointermove', sample), sample, {
          left: 0,
          top: 0,
        } as DOMRect);
        expect(
          f.localScene.getEffectiveNode(text.id)!.components.text!.autoResize,
        ).toBe('fixed');
        applyDeltaV2ToPool(native, serializer.serializeIncremental());
        expect(
          native.get(serializer.internedId(text.id)!)!.text!.autoResize,
        ).toBe(0);
        firstPreviewRevision ??= serializer.expectedTextLayoutRevision(text.id);
        expect(firstPreviewRevision).not.toBeNull();
        expect(serializer.expectedTextLayoutRevision(text.id)).toBe(
          firstPreviewRevision,
        );
      }
      interaction.onPointerMove(ptr('pointermove', start), start, {
        left: 0,
        top: 0,
      } as DOMRect);
      expect(f.localScene.isEmpty()).toBe(true);
      applyDeltaV2ToPool(native, serializer.serializeIncremental());
      expect(
        native.get(serializer.internedId(text.id)!)!.text!.autoResize,
      ).toBe(2);
      interaction.onPointerMove(ptr('pointermove', end), end, {
        left: 0,
        top: 0,
      } as DOMRect);
      const previewMode = f.drawn().getNode(text.id)!.components.text!
        .autoResize;
      expect(
        f.localScene.getEffectiveNode(text.id)!.components.text!.autoResize,
      ).toBe('fixed');
      expect(graph.getNode(text.id)!.components.text!.autoResize).toBe(
        'auto-width',
      );
      await interaction.onPointerUp(ptr(terminal, end));
      expect(graph.getNode(text.id)!.components.text!.autoResize).toBe(
        terminal === 'pointerup' ? 'fixed' : 'auto-width',
      );
      expect(f.localScene.isEmpty()).toBe(true);
      expect(previewMode).toBe('fixed');
    } finally {
      await interaction.onPointerUp(ptr('pointercancel', end));
      serializer.dispose();
      graph.destroy();
    }
  },
);

it.each(['pointerup', 'pointercancel'])(
  'previews an instance root corner before %s and releases the overlay',
  async (terminal) => {
    const graph = createStandaloneSceneGraph();
    const variant = createNode('frame', {
      transform: { width: 200, height: 200 },
      componentVariant: { coordinates: {} },
    });
    const set = createNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    });
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { x: 300, y: 0, width: 200, height: 200, rotation: 0 },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
    const f = fixture(graph, instance.id);
    const before = graph.getNode(instance.id);
    const interaction = new CornerRadiusInteraction(f.context);
    const handles = buildCornerRadiusHitHandles({
      selectedIds: new Set([instance.id]),
      graph,
      presence: f.presence,
      worldTransformCache: f.context.worldTransformCache,
      viewport: f.state.getViewport(),
    });
    const corner = handles.find((value) => value.cornerIndex === 0)!;
    const event = (type: string, dx = 0) =>
      ({
        type,
        clientX: corner.screenX + dx,
        clientY: corner.screenY + dx,
        altKey: false,
      }) as PointerEvent;
    const resolved = () =>
      resolveSceneTarget({
        pageId: f.state.getActivePageId(),
        graph: effectiveSceneGraph(graph, f.localScene),
        components: f.state.getComponentIndex(),
        target: nodeSceneTarget(instance.id),
      })!.node;
    try {
      expect(
        interaction.onPointerDown(event('pointerdown'), { x: 0, y: 0 }, {
          left: 0,
          top: 0,
        } as DOMRect),
      ).toBe(true);
      interaction.onPointerMove(event('pointermove', 12), { x: 0, y: 0 }, {
        left: 0,
        top: 0,
      } as DOMRect);
      expect(resolved().components.cornerRadius!.cornerRadius).toEqual(
        uniformValue(28),
      );
      expect(graph.getNode(instance.id)).toEqual(before);
      await interaction.onPointerUp(event(terminal));
      expect(f.localScene.isEmpty()).toBe(true);
      expect(resolved().components.cornerRadius!.cornerRadius).toEqual(
        uniformValue(terminal === 'pointerup' ? 28 : 0),
      );
    } finally {
      await interaction.onPointerUp(event('pointercancel'));
      graph.destroy();
    }
  },
);
