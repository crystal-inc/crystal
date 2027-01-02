/**
 * Copies of one component whose label has a text, and another change, of its
 * own. Their text is longer than one reader may measure for two of them, so a
 * reader that comes to them by itself depends on what the canvas measured.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestComponentIndex } from '@repo/engine/testing';
import { SpatialIndex, type Bounds } from '@repo/engine/geometry';
import {
  componentLayerId,
  InstanceTreeMemo,
  LocalScene,
  resolveInstanceTree,
  type SceneTarget,
} from '@repo/engine/scene';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { drawnSceneRead } from '../../src/interactions/helpers/drawnSceneRead';
import { MarqueeInteraction } from '../../src/interactions/gestures/MarqueeInteraction';
import { DeltaSerializerV2 } from '../../src/render-core/delta/DeltaSerializerV2';
import { AutoLayoutCanvasPreviewStore } from '../../src/systems/AutoLayoutCanvasPreviewStore';
import { SpatialIndexSystem } from '../../src/systems/SpatialIndexSystem';
import {
  getActiveTextLayoutMetricsProvider,
  setActiveTextLayoutMetricsProvider,
} from '../../src/text-metrics';
import { nodeSelection } from '../_sceneSelection';
import {
  BoxMirror,
  cardDesign,
  overrideProvider,
} from '../render-core/delta/_instanceTextDesign';

const LONG_TEXT = 'override '.repeat(260);
/** The label at its measured 120, and the padding of the card around it. */
const CARD_WIDTH = 130;

function canvas(options: { readonly inColumn?: boolean } = {}) {
  const { graph, instanceIds, columnId } = cardDesign(8, {
    ...options,
    overrideFor: () => LONG_TEXT,
  });
  for (const id of instanceIds) {
    const { properties } = graph.getNode(id)!.components.instanceOverrides!;
    graph.updateComponent(id, 'instanceOverrides', {
      properties: [
        ...properties,
        {
          layerPath: [componentLayerId('label')],
          property: {
            kind: 'component-field',
            component: 'text',
            path: ['verticalAlign'],
          },
          value: { kind: 'value', value: 'bottom' },
        },
      ],
    });
  }
  const requests = overrideProvider();
  const components = createTestComponentIndex(graph, 'page');
  const memo = new InstanceTreeMemo();
  const localScene = new LocalScene(graph);
  let selected: readonly SceneTarget[] = [];
  const state = {
    getGraph: () => graph,
    getActivePageId: () => 'page',
    getComponentIndex: () => components,
    getActiveTool: () => ({ activeTool: 'move' }),
    getSelection: () => nodeSelection([columnId ?? instanceIds[0]!]),
    getViewport: () => ({ scale: 1 }),
    clearSelection: vi.fn(),
    select: (targets: readonly SceneTarget[]) => {
      selected = targets;
    },
  };
  const context = {
    state,
    localScene,
    presence: { getLocalPresence: () => null },
    requestRender: vi.fn(),
    spatialIndex: new SpatialIndex(),
    insertionIndex: new SpatialIndex(),
    instanceTrees: memo,
    getTextLayoutMetricsProvider: getActiveTextLayoutMetricsProvider,
  } as unknown as SharedEngineContext;
  new SpatialIndexSystem().init(context);
  const serializer = new DeltaSerializerV2(graph, localScene, {
    pageId: 'page',
    components,
    get memo() {
      return memo.pass();
    },
  });
  const drawn = new BoxMirror();
  drawn.apply(serializer.serializeBulk());
  return {
    context,
    requests,
    columnId,
    instanceIds,
    drawnWidths: () =>
      instanceIds.map((id) => drawn.get(serializer.internedId(id))?.w),
    marquee({ x, y, width, height }: Bounds) {
      const drag = new MarqueeInteraction(context);
      const rect = {} as DOMRect;
      drag.onPointerDown({} as PointerEvent, { x, y }, rect);
      drag.onPointerMove(
        {} as PointerEvent,
        { x: x + width, y: y + height },
        rect,
      );
      drag.onPointerUp({} as PointerEvent);
      return selected.map((target) =>
        target.kind === 'node' ? target.nodeId : target.instanceId,
      );
    },
  };
}

describe('a reader that comes to alike copies by itself', () => {
  afterEach(() => setActiveTextLayoutMetricsProvider(null));

  it('selects with a marquee every copy the canvas draws under it', () => {
    const { instanceIds, drawnWidths, marquee, requests } = canvas();
    expect(drawnWidths()).toEqual(instanceIds.map(() => CARD_WIDTH));
    // Past the width the cards would have with the component's own label.
    const overRightEdges = { x: 112, y: -10, width: 10, height: 340 };
    expect(marquee(overRightEdges)).toEqual(instanceIds);
    expect(requests).toHaveLength(1);
  });

  it('reads the box of any one copy as the canvas draws it', () => {
    const { context, instanceIds, requests } = canvas();
    requests.length = 0;
    // What a click, a label and the selection chrome read.
    const widths = [...instanceIds]
      .reverse()
      .map(
        (instanceId) =>
          resolveInstanceTree({ ...drawnSceneRead(context), instanceId })?.root
            .node.components.transform.width,
      );
    expect(widths).toEqual(instanceIds.map(() => CARD_WIDTH));
    expect(requests).toEqual([]);
  });

  it('previews how a column of copies would hug them', () => {
    const { context, columnId, requests } = canvas({ inColumn: true });
    requests.length = 0;
    const preview = new AutoLayoutCanvasPreviewStore(context);
    preview.setPreview({
      kind: 'container-sizing',
      target: { kind: 'node', nodeId: columnId! },
      axis: 'horizontal',
      value: 'hug',
    });
    const right = preview.resolve().map(({ points }) => points[1].x);
    expect(right).toEqual([CARD_WIDTH]);
    expect(requests).toEqual([]);
  });
});
