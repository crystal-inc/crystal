import { createStagingHarness } from '../../core/arrivalStaging/_stagingHarness';
import { targetSelection } from '../../_sceneSelection';
import { dragPresence } from '../../_gesturePresence';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  type FlexLayout,
} from '@repo/engine/layout';
import {
  componentLayerId,
  LocalScene,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { collectAutoLayoutCanvasChrome } from '../../../src/render-core/chrome/collectAutoLayoutCanvasChrome';
import { resolveAutoLayoutCanvasState } from '../../../src/render-core/chrome/autoLayoutCanvasState';
import { MEASURE_LABEL_INK } from '../../../src/config';
import { makeHarness } from '../../interactions/_selectionHarness';

function fixture(layout: Partial<FlexLayout> = {}, count = 3) {
  const graph = createStandaloneSceneGraph();
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 240, height: 120 },
    children: {
      clipContent: false,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        padding: { top: 12, right: 12, bottom: 12, left: 12 },
        distribution: { mode: 'packed', gap: 12 },
        ...layout,
      },
    },
  });
  graph.addNode(frame);
  const children = Array.from({ length: count }, (_, i) => {
    const child = createTestNode('rect', {
      transform: { x: 12 + i * 52, y: 12, width: 40, height: 30 },
    });
    graph.addNode(child, frame.id);
    return child;
  });
  const h = makeHarness(graph);
  h.ctx.localScene = new LocalScene(graph);
  h.ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
  const collect = (x = 100, y = 80) =>
    collectAutoLayoutCanvasChrome({ context: h.ctx, pointer: { x, y } });
  return { ...h, graph, frame, children, collect };
}

describe('selected Auto Layout child context', () => {
  it('excludes departing targets and flow children from spacing chrome immediately', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    const child = createTestNode('rect', {
      transform: { x: 10, y: 10, width: 30, height: 20 },
    });
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    const { ctx } = makeHarness(graph);
    const harness = createStagingHarness(graph);
    ctx.staging = harness.staging;
    const parentTarget = { kind: 'node' as const, nodeId: parent.id };
    const childTarget = { kind: 'node' as const, nodeId: child.id };
    const pointer = { x: 15, y: 15 };
    const chrome = () =>
      collectAutoLayoutCanvasChrome({ context: ctx, pointer: null });
    try {
      ctx.state.setHovered(parentTarget);
      expect(
        resolveAutoLayoutCanvasState(ctx, pointer)?.childQuads,
      ).toHaveLength(1);
      ctx.state.select([childTarget]);
      expect(chrome().marks.some(({ kind }) => kind === 'content-dash')).toBe(
        true,
      );

      const childDeparture = harness.staging.beginDeparture({
        pageId: 'page',
        rootIds: [child.id],
      });
      expect(chrome().marks.some(({ kind }) => kind === 'content-dash')).toBe(
        false,
      );
      ctx.state.select([]);
      ctx.state.setHovered(parentTarget);
      expect(
        resolveAutoLayoutCanvasState(ctx, pointer)?.childQuads,
      ).toHaveLength(0);
      childDeparture.end();
      expect(
        resolveAutoLayoutCanvasState(ctx, pointer)?.childQuads,
      ).toHaveLength(1);

      ctx.state.select([parentTarget]);
      expect(resolveAutoLayoutCanvasState(ctx, pointer)?.frameId).toBe(
        parent.id,
      );
      const parentDeparture = harness.staging.beginDeparture({
        pageId: 'page',
        rootIds: [parent.id],
      });
      expect(resolveAutoLayoutCanvasState(ctx, pointer)).toBeNull();
      parentDeparture.end();
      expect(resolveAutoLayoutCanvasState(ctx, pointer)?.frameId).toBe(
        parent.id,
      );
    } finally {
      harness.dispose();
    }
  });

  const outer = [
    { x: 0, y: 0 },
    { x: 240, y: 0 },
    { x: 240, y: 120 },
    { x: 0, y: 120 },
  ];

  it('keeps only the selected child parent outline with or without a parent hover', () => {
    const f = fixture();
    f.ctx.state.select([{ kind: 'node', nodeId: f.children[0]!.id }]);
    f.ctx.state.setHovered(null);
    const parentOutline = [
      {
        kind: 'content-dash',
        points: outer,
        color: f.ctx.state.getTheme().selectionColor,
        state: 'emphasized',
      },
    ];
    expect(
      collectAutoLayoutCanvasChrome({ context: f.ctx, pointer: null }).marks,
    ).toEqual(parentOutline);
    f.ctx.state.setHovered({ kind: 'node', nodeId: f.frame.id });
    expect(f.collect(190, 80).marks).toEqual(parentOutline);
  });

  it('shows only the immediate Auto Layout parent of a nested selected child', () => {
    const f = fixture({}, 0);
    const nested = createTestNode('frame', {
      transform: { x: 20, y: 25, width: 80, height: 50 },
      children: { clipContent: false, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });
    f.graph.addNode(nested, f.frame.id);
    const child = createTestNode('rect', {
      transform: { x: 5, y: 6, width: 20, height: 20 },
    });
    f.graph.addNode(child, nested.id);
    f.ctx.state.select([{ kind: 'node', nodeId: child.id }]);
    expect(
      collectAutoLayoutCanvasChrome({ context: f.ctx, pointer: null }).marks,
    ).toMatchObject([
      {
        kind: 'content-dash',
        points: [
          { x: 20, y: 25 },
          { x: 100, y: 25 },
          { x: 100, y: 75 },
          { x: 20, y: 75 },
        ],
      },
    ]);
  });

  it('does not show a parent dash for multiselection or a non-Auto Layout parent', () => {
    const f = fixture();
    f.ctx.state.select(
      f.children.slice(0, 2).map((child) => ({
        kind: 'node' as const,
        nodeId: child.id,
      })),
    );
    expect(
      collectAutoLayoutCanvasChrome({ context: f.ctx, pointer: null }).marks,
    ).toEqual([]);
    const plainParent = createTestNode('frame', {
      transform: { x: 300, y: 0, width: 100, height: 100 },
    });
    f.graph.addNode(plainParent);
    const plainChild = createTestNode('rect');
    f.graph.addNode(plainChild, plainParent.id);
    f.ctx.state.select([{ kind: 'node', nodeId: plainChild.id }]);
    expect(
      collectAutoLayoutCanvasChrome({ context: f.ctx, pointer: null }).marks,
    ).toEqual([]);
  });

  it('outlines the logical Auto Layout parent of a selected instance layer', () => {
    const f = fixture({}, 0);
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      componentVariant: { coordinates: {} },
    });
    variant.id = 'variant';
    const parentLayerId = componentLayerId('parent');
    const childLayerId = componentLayerId('child');
    const parent = createTestNode('frame', {
      transform: { x: 30, y: 15, width: 100, height: 70 },
      componentLayer: { id: parentLayerId },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    const child = createTestNode('rect', {
      componentLayer: { id: childLayerId },
    });
    source.addNode(set);
    source.addNode(variant, set.id);
    source.addNode(parent, variant.id);
    source.addNode(child, parent.id);
    const instance = createTestNode('frame', {
      transform: { x: 300, y: 40, width: 240, height: 120 },
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    f.graph.addNode(instance);
    const index: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: source }
          : undefined,
      getComponentSet: () => set,
      getVariant: () => variant,
      getVariantLayer: () => parent,
      getInstances: () => [],
    };
    f.ctx.state.getComponentIndex = () => index;
    f.ctx.state.getSelection = () =>
      targetSelection([
        {
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath: [parentLayerId, childLayerId],
        },
      ]);
    expect(
      collectAutoLayoutCanvasChrome({ context: f.ctx, pointer: null }).marks,
    ).toMatchObject([
      {
        kind: 'content-dash',
        points: [
          { x: 330, y: 55 },
          { x: 430, y: 55 },
          { x: 430, y: 125 },
          { x: 330, y: 125 },
        ],
      },
    ]);
  });

  it('keeps a hovered unrelated Auto Layout preview separate', () => {
    const f = fixture();
    const other = createTestNode('frame', {
      transform: { x: 300, y: 0, width: 100, height: 100 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
        },
      },
    });
    f.graph.addNode(other);
    f.ctx.state.select([{ kind: 'node', nodeId: f.children[0]!.id }]);
    f.ctx.state.setHovered({ kind: 'node', nodeId: other.id });
    expect(
      f
        .collect(350, 50)
        .marks.filter((mark) => mark.kind === 'content-dash')
        .map((mark) => mark.points),
    ).toEqual([
      outer,
      [
        { x: 310, y: 10 },
        { x: 390, y: 10 },
        { x: 390, y: 90 },
        { x: 310, y: 90 },
      ],
    ]);
  });
});

describe('contextual Auto Layout chrome', () => {
  it('uses the selection color for hovered outlines and selected padding without showing both', () => {
    const f = fixture();
    const accent = 0x3468c8ff;
    const theme = f.ctx.state.getTheme();
    vi.spyOn(f.ctx.state, 'getTheme').mockReturnValue({
      ...theme,
      selectionColor: accent,
    });
    f.ctx.state.clearSelection();
    f.ctx.state.setHovered({ kind: 'node', nodeId: f.frame.id });
    const outline = f.collect();
    expect(outline.marks).toHaveLength(4);
    for (const mark of outline.marks) {
      expect(mark).toMatchObject({
        kind: 'content-dash',
        color: accent,
        state: 'emphasized',
      });
    }
    expect(outline.marks[1]?.points).toEqual([
      { x: 12, y: 12 },
      { x: 52, y: 12 },
      { x: 52, y: 42 },
      { x: 12, y: 42 },
    ]);
    expect(outline.labels).toEqual([]);

    f.ctx.state.select([{ kind: 'node', nodeId: f.frame.id }]);
    expect(f.collect().marks.some((mark) => mark.kind === 'content-dash')).toBe(
      false,
    );
    f.ctx.state.setHovered(null);

    const padding = f.collect(30, 6);
    const paddingMarks = padding.marks.filter(
      (mark) => mark.color !== 0xf24eabff,
    );
    expect(paddingMarks).not.toHaveLength(0);
    expect(paddingMarks.every((mark) => mark.color === accent)).toBe(true);
    // The value stands on a plate of its hatch's colour, not in the hatch.
    expect(padding.labels).toHaveLength(1);
    expect(padding.labels[0]).toMatchObject({
      color: MEASURE_LABEL_INK,
      pill: { background: accent },
    });

    const topKnob = f.collect(120, 6);
    expect(topKnob.labels.map((label) => label.text)).toEqual(['12']);
    expect(
      topKnob.marks
        .filter((mark) => mark.color === 0xf24eabff)
        .every((mark) => mark.state === 'quiet'),
    ).toBe(true);
  });
  it('omits only the content boundary at zero padding while keeping child dashes', () => {
    const f = fixture({ padding: { top: 0, right: 0, bottom: 0, left: 0 } });
    f.ctx.state.clearSelection();
    f.ctx.state.setHovered({ kind: 'node', nodeId: f.frame.id });
    expect(f.collect().marks).toHaveLength(3);
    expect(f.collect().marks.map((mark) => mark.points[0])).toEqual([
      { x: 12, y: 12 },
      { x: 64, y: 12 },
      { x: 116, y: 12 },
    ]);
    const empty = fixture(
      { padding: { top: 0, right: 0, bottom: 0, left: 0 } },
      0,
    );
    empty.ctx.state.clearSelection();
    empty.ctx.state.setHovered({ kind: 'node', nodeId: empty.frame.id });
    expect(empty.collect().marks).toEqual([]);
  });
  it('keeps quiet handles without bands over a selected frame even when a child is hovered', () => {
    const f = fixture();
    f.ctx.state.setHovered({ kind: 'node', nodeId: f.children[0]!.id });
    const result = f.collect();
    expect(
      result.marks.filter((m) => m.kind === 'padding-handle'),
    ).toHaveLength(4);
    expect(result.marks.filter((mark) => mark.kind === 'gap-band')).toEqual([]);
    expect(
      result.marks.filter((mark) => mark.kind === 'gap-handle'),
    ).toHaveLength(2);
    expect(
      result.marks
        .filter((m) => m.color === 0xf24eabff)
        .every((m) => m.state === 'quiet'),
    ).toBe(true);
    expect(result.marks.every((mark) => mark.state === 'quiet')).toBe(true);
    expect(result.labels).toEqual([]);
    f.ctx.state.setHovered({ kind: 'node', nodeId: f.frame.id });
    expect(
      f.collect().marks.filter((mark) => mark.kind === 'gap-band'),
    ).toEqual([]);
    expect(f.collect(300, 80).marks).toEqual([]);
    expect(
      collectAutoLayoutCanvasChrome({ context: f.ctx, pointer: null }).marks,
    ).toEqual([]);
  });
  it('emphasizes every gap but labels only the hovered gap', () => {
    const f = fixture();
    const result = f.collect(58, 27);
    expect(
      result.marks.filter((mark) => mark.kind === 'gap-band'),
    ).toHaveLength(2);
    expect(
      result.marks
        .filter((mark) => mark.kind === 'gap-band')
        .every((mark) => mark.color === 0xf24eabff),
    ).toBe(true);
    expect(
      result.marks
        .filter((m) => m.color === 0xf24eabff)
        .every((m) => m.state === 'emphasized'),
    ).toBe(true);
    expect(result.labels.map((l) => l.text)).toEqual(['12']);
    expect(
      resolveAutoLayoutCanvasState(f.ctx, { x: 58, y: 27 })?.hit?.handle.id,
    ).toBe('gap:main:0:1');
  });
  it('reveals only the hovered padding band at each physical edge and clears it on leave', () => {
    const f = fixture();
    const edges = [
      {
        side: 'top',
        x: 30,
        y: 6,
        points: [
          [0, 0],
          [240, 0],
          [240, 12],
          [0, 12],
        ],
      },
      {
        side: 'right',
        x: 234,
        y: 90,
        points: [
          [228, 12],
          [240, 12],
          [240, 108],
          [228, 108],
        ],
      },
      {
        side: 'bottom',
        x: 30,
        y: 114,
        points: [
          [0, 108],
          [240, 108],
          [240, 120],
          [0, 120],
        ],
      },
      {
        side: 'left',
        x: 6,
        y: 90,
        points: [
          [0, 12],
          [12, 12],
          [12, 108],
          [0, 108],
        ],
      },
    ] as const;
    const idleBands = () =>
      f.collect().marks.filter((mark) => mark.kind === 'gap-band');
    expect(idleBands()).toEqual([]);
    for (const { side, x, y, points } of edges) {
      const hovered = f.collect(x, y);
      expect(
        hovered.marks.filter((mark) => mark.kind === 'gap-band'),
        side,
      ).toEqual([
        {
          kind: 'gap-band',
          points: points.map(([x, y]) => ({ x, y })),
          color: f.ctx.state.getTheme().selectionColor,
          state: 'emphasized',
        },
      ]);
      expect(
        hovered.marks
          .filter((mark) => mark.color === 0xf24eabff)
          .every((mark) => mark.state === 'quiet'),
        side,
      ).toBe(true);
      expect(
        hovered.labels.map((label) => label.text),
        side,
      ).toEqual(['12']);
      expect(idleBands(), side).toEqual([]);
    }
  });

  it('distinguishes hovering spacing areas from editing their padding and gap knobs', () => {
    const f = fixture({ distribution: { mode: 'packed', gap: 80 } }, 2);
    f.graph.updateComponent(f.children[1]!.id, 'transform', { x: 132 });
    const handles = [
      { id: 'padding:top', far: { x: 30, y: 6 }, near: { x: 120, y: 6 } },
      { id: 'gap:main:0:1', far: { x: 65, y: 15 }, near: { x: 92, y: 27 } },
    ];
    for (const { id, far, near } of handles) {
      const area = resolveAutoLayoutCanvasState(f.ctx, far);
      expect(area?.hit?.handle.id).toBe(id);
      expect(area?.editHit).toBeNull();
      const knob = resolveAutoLayoutCanvasState(f.ctx, near);
      expect(knob?.hit?.handle.id).toBe(id);
      expect(knob?.editHit?.handle.id).toBe(id);
    }
  });

  it('uses Auto without a resolved numeric distance', () => {
    const f = fixture({ distribution: { mode: 'between', gap: 12 } });
    // Three 40px children occupy 216px: each resolved gap is 48px.
    f.children.forEach((child, index) =>
      f.graph.updateComponent(child.id, 'transform', { x: 12 + index * 88 }),
    );
    const result = f.collect(76, 27);
    expect(result.labels.map((l) => l.text)).toEqual(['Auto']);
    // Computed gaps keep their hover band but paint no draggable knob.
    expect(result.marks.some((m) => m.kind === 'gap-band')).toBe(true);
    expect(result.marks.some((m) => m.kind === 'gap-handle')).toBe(false);
    expect(result.marks.some((m) => m.kind === 'padding-handle')).toBe(true);
    const state = resolveAutoLayoutCanvasState(f.ctx, { x: 76, y: 27 });
    expect(state?.hit?.handle.value).toBe('Auto');
    expect(state?.editHit).toBeNull();
  });
  it.each([0, 1])('keeps padding with %i children and omits gaps', (count) => {
    const f = fixture({}, count);
    expect(f.collect().marks.map((m) => m.kind)).toEqual([
      ...Array(4).fill('padding-handle'),
    ]);
  });
  it('suppresses marks for multiple selection, locked frames, and irrelevant tools', () => {
    const f = fixture();
    f.ctx.state.select([
      { kind: 'node', nodeId: f.frame.id },
      { kind: 'node', nodeId: f.children[0]!.id },
    ]);
    expect(f.collect().marks).toEqual([]);
    f.ctx.state.select([{ kind: 'node', nodeId: f.frame.id }]);
    f.graph.updateComponent(f.frame.id, 'appearance', { locked: true });
    expect(f.collect().marks).toEqual([]);
    f.graph.updateComponent(f.frame.id, 'appearance', { locked: false });
    f.setActiveTool('pen');
    expect(f.collect().marks).toEqual([]);
  });
  it('reduces labels before handles and keeps areas hidden when no handle can be hovered', () => {
    const f = fixture({}, 2);
    f.ctx.state.getViewport = () => ({ x: 0, y: 0, scale: 0.25 });
    expect(f.collect(58, 27).labels).toEqual([]);
    expect(f.collect().marks.some((m) => m.kind === 'gap-handle')).toBe(true);
    f.ctx.state.getViewport = () => ({ x: 0, y: 0, scale: 0.02 });
    const result = f.collect(58, 27);
    expect(result.labels).toEqual([]);
    expect(result.marks.some((m) => m.kind.endsWith('handle'))).toBe(false);
    expect(
      result.marks.filter(
        (m) => m.kind === 'gap-band' && m.color === 0xf24eabff,
      ),
    ).toHaveLength(0);
  });
  it('uses transformed child reservations in the resolved layout', () => {
    const f = fixture({}, 2);
    f.graph.updateComponent(f.children[0]!.id, 'transform', {
      rotation: 90,
      x: 7,
      y: 17,
    });
    f.graph.updateComponent(f.children[1]!.id, 'transform', { x: 54 });
    // First child's reserved width is 30 (its original height), starting at 12.
    expect(
      f
        .collect(48, 30)
        .marks.find((m) => m.kind === 'gap-band' && m.color === 0xf24eabff)
        ?.points,
    ).toEqual([
      { x: 42, y: 12 },
      { x: 54, y: 12 },
      { x: 54, y: 52 },
      { x: 42, y: 52 },
    ]);
  });
  it('retains exact Wrap membership when rows have coincident cross coordinates', () => {
    const f = fixture(
      { wrap: true, counterAxis: { mode: 'auto', gap: -30 } },
      4,
    );
    f.graph.updateComponent(f.frame.id, 'transform', { width: 116 });
    f.children.forEach((child, index) =>
      f.graph.updateComponent(child.id, 'transform', {
        x: 12 + (index % 2) * 52,
      }),
    );
    const state = resolveAutoLayoutCanvasState(f.ctx, { x: 60, y: 60 });
    expect(state?.geometry.gapHandles.map((h) => h.id)).toEqual([
      'gap:main:0:1',
      'gap:main:1:3',
      'gap:counter:0:2',
    ]);
  });
});

describe('Auto Layout effective context', () => {
  it('suppresses read-only and actively moved frames', () => {
    const f = fixture();
    expect(
      collectAutoLayoutCanvasChrome({
        context: f.ctx,
        pointer: { x: 100, y: 80 },
        readOnly: true,
      }).marks,
    ).toEqual([]);
    f.setPresence(dragPresence(f.graph, f.frame.id, 10, 20));
    expect(f.collect().marks).toEqual([]);
  });
  it('shows only the selected nested frame and follows its live ancestor affine', () => {
    const f = fixture({}, 0);
    const parent = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400 },
      children: { clipContent: false, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });
    f.graph.addNode(parent);
    f.graph.moveNode(f.frame.id, parent.id);
    f.setPresence({
      gestureId: 'live',
      kind: 'local-transform',
      nodeIds: [parent.id],
      overrides: new Map([
        [
          parent.id,
          {
            transform: {
              ...parent.components.transform,
              x: 100,
              y: 50,
              rotation: 90,
            },
          },
        ],
      ]),
    });
    const result = f.collect(400, 150);
    expect(result.marks).toHaveLength(6);
    expect(
      result.marks.filter((mark) => mark.kind === 'content-dash'),
    ).toHaveLength(1);
    expect(
      result.marks.find((mark) => mark.kind === 'padding-handle')?.points[0].x,
    ).toBeCloseTo(500);
    expect(
      result.marks.find((mark) => mark.kind === 'padding-handle')?.points[0].y,
    ).toBeCloseTo(170);
    expect(f.collect(100, 80).marks).toMatchObject([
      {
        kind: 'content-dash',
        points: [
          { x: 500, y: 50 },
          { x: 500, y: 450 },
          { x: 100, y: 450 },
          { x: 100, y: 50 },
        ],
      },
    ]);
  });
  it.each([0, -8])(
    'omits unhovered area seams at tiny zoom for gap %i',
    (gap) => {
      const f = fixture({ distribution: { mode: 'packed', gap } });
      f.children.forEach((child, index) =>
        f.graph.updateComponent(child.id, 'transform', {
          x: 12 + index * (40 + gap),
        }),
      );
      f.ctx.state.getViewport = () => ({ x: 0, y: 0, scale: 0.02 });
      const result = f.collect();
      expect(result.marks.some((mark) => mark.kind.endsWith('handle'))).toBe(
        false,
      );
      expect(
        result.marks.filter(
          (mark) => mark.kind === 'gap-band' && mark.color === 0xf24eabff,
        ),
      ).toHaveLength(0);
    },
  );
  it.each(['root', 'layer'] as const)(
    'reads effective spacing overrides for an instance %s',
    (kind) => {
      const f = fixture({}, 0);
      const source = createStandaloneSceneGraph();
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      const variant = createTestNode('frame', {
        transform: { width: 240, height: 120 },
        componentVariant: { coordinates: {} },
        children: f.frame.components.children,
      });
      variant.id = 'variant';
      const layerId = componentLayerId('layout');
      const layer = createTestNode('frame', {
        transform: { width: 100, height: 60 },
        componentLayer: { id: layerId },
        children: f.frame.components.children,
      });
      source.addNode(set);
      source.addNode(variant, set.id);
      source.addNode(layer, variant.id);
      const sibling = createTestNode('rect', {
        transform: { width: 20, height: 20 },
        componentLayer: { id: componentLayerId('sibling') },
      });
      source.addNode(sibling, variant.id);
      for (let i = 0; i < 2; i++)
        source.addNode(
          createTestNode('rect', {
            transform: { width: 10, height: 10 },
            componentLayer: { id: componentLayerId(`child-${i}`) },
          }),
          layer.id,
        );
      const layerPath = kind === 'root' ? [] : [layerId];
      const instance = createTestNode('frame', {
        transform: { width: 240, height: 120 },
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: {
          properties: [
            {
              layerPath,
              property: {
                kind: 'component-field',
                component: 'children',
                path: ['flexLayout', 'padding', 'top'],
              },
              value: { kind: 'value', value: 24 },
            },
            {
              layerPath,
              property: {
                kind: 'component-field',
                component: 'children',
                path: ['flexLayout', 'distribution', 'gap'],
              },
              value: { kind: 'value', value: 28 },
            },
          ],
        },
      });
      f.graph.addNode(instance);
      const index: ComponentIndexReader = {
        resolveComponentSet: ({ pageId, nodeId }) =>
          nodeId === set.id
            ? { address: { pageId, nodeId }, node: set, scene: source }
            : undefined,
        getComponentSet: () => set,
        getVariant: () => variant,
        getVariantLayer: () => layer,
        getInstances: () => [],
      };
      f.ctx.state.getComponentIndex = () => index;
      f.ctx.state.getSelection = () =>
        targetSelection([
          kind === 'root'
            ? { kind: 'node', nodeId: instance.id }
            : {
                kind: 'instance-layer',
                instanceId: instance.id,
                layerPath: [layerId],
              },
        ]);
      const result = resolveAutoLayoutCanvasState(f.ctx, { x: 50, y: 50 });
      expect(
        result?.geometry.paddingHandles.find((handle) => handle.side === 'top')
          ?.value,
      ).toBe(24);
      expect(result?.geometry.gapHandles.map((handle) => handle.value)).toEqual(
        [28],
      );
    },
  );
});

it('keeps effective child baseline positions and excludes non-flow children', () => {
  const f = fixture({}, 2);
  f.graph.updateComponent(f.children[0]!.id, 'transform', { y: 24 });
  const hidden = createTestNode('rect', {
    appearance: { visible: false },
    transform: { x: 20, width: 200, height: 90 },
  });
  const absolute = createTestNode('rect', {
    transform: { x: 20, width: 200, height: 90 },
    layoutChild: {
      participation: 'absolute',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      bounds: { horizontal: {}, vertical: {} },
    },
  });
  f.graph.addNode(hidden, f.frame.id);
  f.graph.addNode(absolute, f.frame.id);
  expect(
    f
      .collect(58, 30)
      .marks.filter(
        (mark) => mark.kind === 'gap-band' && mark.color === 0xf24eabff,
      )
      .map((mark) => mark.points),
  ).toEqual([
    [
      { x: 52, y: 12 },
      { x: 64, y: 12 },
      { x: 64, y: 54 },
      { x: 52, y: 54 },
    ],
  ]);
});

it('shows an unselected hovered frame while an unrelated object remains selected', () => {
  const f = fixture();
  f.ctx.state.select([{ kind: 'node', nodeId: f.children[0]!.id }]);
  f.ctx.state.setHovered({ kind: 'node', nodeId: f.frame.id });
  expect(f.collect().marks.map((mark) => mark.kind)).toEqual(['content-dash']);
});

it.each([0, 90])(
  'hovers a wide gap band away from its handle at rotation %i',
  (rotation) => {
    const f = fixture({ distribution: { mode: 'packed', gap: 80 } }, 2);
    f.graph.updateComponent(f.frame.id, 'transform', { rotation });
    f.graph.updateComponent(f.children[1]!.id, 'transform', { x: 132 });
    const point = rotation === 0 ? { x: 65, y: 15 } : { x: 165, y: 5 };
    const result = f.collect(point.x, point.y);
    expect(result.labels.map((label) => label.text)).toEqual(['80']);
    expect(
      result.marks
        .filter((mark) => mark.color === 0xf24eabff)
        .every((mark) => mark.state === 'emphasized'),
    ).toBe(true);
    expect(
      resolveAutoLayoutCanvasState(f.ctx, point)?.hit?.distancePx,
    ).toBeCloseTo(0);
  },
);

it('hits the short zero-gap knob with slop without grabbing its entire logical seam', () => {
  const f = fixture({ distribution: { mode: 'packed', gap: 0 } }, 2);
  f.children.forEach((child, index) =>
    f.graph.updateComponent(child.id, 'transform', {
      x: 12 + index * 40,
      height: 80,
    }),
  );
  expect(
    resolveAutoLayoutCanvasState(f.ctx, { x: 52, y: 64 })?.hit,
  ).toMatchObject({ handle: { id: 'gap:main:0:1' }, distancePx: 7 });
  expect(resolveAutoLayoutCanvasState(f.ctx, { x: 52, y: 88 })?.hit).toBeNull();
});

it.each(['source lock', 'effective lock override'] as const)(
  'hides spacing and hit targets below a logical instance ancestor with %s',
  (lockMode) => {
    const f = fixture({}, 0);
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: {
        defaultVariantId: 'locked-parent-variant',
        variantAxes: [],
      },
    });
    const variant = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      componentVariant: { coordinates: {} },
    });
    variant.id = 'locked-parent-variant';
    const parentLayerId = componentLayerId('parent');
    const layoutLayerId = componentLayerId('grandchild-layout');
    const parent = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      componentLayer: { id: parentLayerId },
    });
    const layout = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      componentLayer: { id: layoutLayerId },
      children: f.frame.components.children,
    });
    source.addNode(set);
    source.addNode(variant, set.id);
    source.addNode(parent, variant.id);
    source.addNode(layout, parent.id);
    const instance = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    f.graph.addNode(instance);
    f.ctx.state.getComponentIndex = () => ({
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: source }
          : undefined,
      getComponentSet: () => set,
      getVariant: () => variant,
      getVariantLayer: ({ layerPath }) =>
        layerPath.at(-1) === layoutLayerId ? layout : parent,
      getInstances: () => [],
    });
    f.ctx.state.getSelection = () =>
      targetSelection([
        {
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath: [parentLayerId, layoutLayerId],
        },
      ]);
    const pointer = { x: 120, y: 6 };
    expect(f.collect(pointer.x, pointer.y).marks).toHaveLength(5);
    expect(resolveAutoLayoutCanvasState(f.ctx, pointer)?.hit?.handle.id).toBe(
      'padding:top',
    );

    if (lockMode === 'source lock') {
      source.updateComponent(parent.id, 'appearance', { locked: true });
    } else {
      f.graph.updateComponent(instance.id, 'instanceOverrides', {
        properties: [
          {
            layerPath: [parentLayerId],
            property: {
              kind: 'component-field',
              component: 'appearance',
              path: ['locked'],
            },
            value: { kind: 'value', value: true },
          },
        ],
      });
    }
    expect(f.collect(pointer.x, pointer.y)).toEqual({ marks: [], labels: [] });
    expect(resolveAutoLayoutCanvasState(f.ctx, pointer)).toBeNull();
  },
);

it.each(['local-transform', 'rotate', 'resize', 'scale'] as const)(
  'keeps the passive parent context on settled geometry during %s',
  (kind) => {
    const f = fixture();
    const child = f.children[0]!;
    f.ctx.state.select([{ kind: 'node', nodeId: child.id }]);
    const owner = f.ctx.localScene.forOwner(Symbol('derived-layout'));
    owner.overrideNode(f.frame.id, { transform: { height: 200 } });
    f.setPresence({
      gestureId: 'box-preview',
      kind,
      nodeIds: [child.id],
      overrides: new Map([
        [
          child.id,
          { transform: { ...child.components.transform, rotation: 90 } },
        ],
      ]),
    });
    const chrome = collectAutoLayoutCanvasChrome({
      context: f.ctx,
      pointer: null,
    });
    expect(chrome.marks).toMatchObject([
      {
        kind: 'content-dash',
        points: [
          { x: 0, y: 0 },
          { x: 240, y: 0 },
          { x: 240, y: 200 },
          { x: 0, y: 200 },
        ],
      },
    ]);
    expect(chrome.marks.every((mark) => mark.kind === 'content-dash')).toBe(
      true,
    );
    owner.clear();
    f.graph.destroy();
  },
);

it('keeps passive move context only while the logical parent is unchanged', () => {
  const f = fixture();
  const child = f.children[0]!;
  f.ctx.state.select([{ kind: 'node', nodeId: child.id }]);
  f.setPresence(dragPresence(f.graph, child.id, 30, 20));
  expect(
    collectAutoLayoutCanvasChrome({ context: f.ctx, pointer: null }).marks,
  ).toMatchObject([{ kind: 'content-dash' }]);
  const destination = createTestNode('frame', {
    transform: { x: 500, width: 200, height: 200 },
    children: { clipContent: false, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
  });
  f.graph.addNode(destination);
  const owner = f.ctx.localScene.forOwner(Symbol('move-destination'));
  owner.reparent(child.id, destination.id);
  expect(
    collectAutoLayoutCanvasChrome({ context: f.ctx, pointer: null }).marks,
  ).toEqual([]);
  owner.clear();
  f.graph.destroy();
});

describe('Auto Layout hovered child boundaries', () => {
  it('does not read children of a plain frame on selection or hover', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 100, y: 50, width: 240, height: 120 },
    });
    graph.batchUpdate(() => {
      graph.addNode(frame);
      for (let index = 0; index < 1_000; index++)
        graph.addNode(createTestNode('rect'), frame.id);
    });
    const { ctx } = makeHarness(graph);
    const target = { kind: 'node' as const, nodeId: frame.id };
    const childReads = vi.spyOn(graph, 'getChildIds');

    ctx.state.select([target]);
    expect(resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })).toBeNull();
    expect(childReads).not.toHaveBeenCalledWith(frame.id);

    ctx.state.select([]);
    ctx.state.setHovered(target);
    expect(resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })).toBeNull();
    expect(childReads).not.toHaveBeenCalledWith(frame.id);
  });

  it('does not read children of a selected Auto Layout when the pointer is outside it', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 100, y: 50, width: 240, height: 120 },
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    graph.addNode(frame);
    graph.addNode(createTestNode('rect'), frame.id);
    const { ctx } = makeHarness(graph);
    ctx.state.select([{ kind: 'node', nodeId: frame.id }]);
    const childReads = vi.spyOn(graph, 'getChildIds');

    expect(resolveAutoLayoutCanvasState(ctx, { x: 500, y: 250 })).toBeNull();
    expect(childReads).not.toHaveBeenCalledWith(frame.id);
    expect(resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })?.frameId).toBe(
      frame.id,
    );
  });

  it('outlines visible and absolute children from committed and live transforms', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame', {
      transform: { x: 100, y: 50, width: 240, height: 120 },
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    graph.addNode(parent);
    const rotated = createTestNode('rect', {
      transform: { x: 10, y: 20, width: 40, height: 20, rotation: 90 },
    });
    const absolute = createTestNode('rect', {
      transform: { x: 80, y: 30, width: 20, height: 10 },
      layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
    });
    const hidden = createTestNode('rect', {
      appearance: { visible: false },
      transform: { x: 120, y: 20, width: 20, height: 10 },
    });
    graph.addNode(rotated, parent.id);
    graph.addNode(absolute, parent.id);
    graph.addNode(hidden, parent.id);
    const { ctx } = makeHarness(graph);
    ctx.state.setHovered({ kind: 'node', nodeId: parent.id });

    expect(
      resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })?.childQuads,
    ).toEqual([
      [
        { x: 140, y: 60 },
        { x: 140, y: 100 },
        { x: 120, y: 100 },
        { x: 120, y: 60 },
      ],
      [
        { x: 180, y: 80 },
        { x: 200, y: 80 },
        { x: 200, y: 90 },
        { x: 180, y: 90 },
      ],
    ]);
    ctx.state.select([{ kind: 'node', nodeId: parent.id }]);
    expect(
      resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })?.childQuads,
    ).toEqual([]);

    ctx.state.clearSelection();
    ctx.state.setHovered({ kind: 'node', nodeId: parent.id });
    const preview = ctx.localScene.forOwner('child-boundary-test');
    preview.overrideNode(parent.id, { transform: { x: 50, y: 20 } });
    preview.overrideNode(rotated.id, {
      transform: { x: 70, y: 10, width: 50, rotation: 0 },
    });
    expect(
      resolveAutoLayoutCanvasState(ctx, { x: 100, y: 40 })?.childQuads,
    ).toEqual([
      [
        { x: 120, y: 30 },
        { x: 170, y: 30 },
        { x: 170, y: 50 },
        { x: 120, y: 50 },
      ],
      [
        { x: 130, y: 50 },
        { x: 150, y: 50 },
        { x: 150, y: 60 },
        { x: 130, y: 60 },
      ],
    ]);
  });

  it('uses exact resolved child layers of an Auto Layout instance', () => {
    const graph = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = createTestNode('frame', {
      transform: { width: 200, height: 100 },
      componentVariant: { coordinates: {} },
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    variant.id = 'variant';
    const child = createTestNode('rect', {
      transform: { x: 20, y: 30, width: 50, height: 40 },
      componentLayer: { id: componentLayerId('child') },
    });
    source.addNode(set);
    source.addNode(variant, set.id);
    source.addNode(child, variant.id);
    const instance = createTestNode('frame', {
      transform: { x: 100, y: 50, width: 200, height: 100 },
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    graph.addNode(instance);
    const { ctx } = makeHarness(graph);
    const index: ComponentIndexReader = {
      getRevision: () => source.getVersion(),
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: source }
          : undefined,
      getComponentSet: () => set,
      getVariant: () => source.getNode(variant.id),
      getVariantLayer: () => child,
      getInstances: () => [],
    };
    ctx.state.getComponentIndex = () => index;
    ctx.state.getSelection = () =>
      targetSelection([], { kind: 'node', nodeId: instance.id });

    expect(
      resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })?.childQuads,
    ).toEqual([
      [
        { x: 110, y: 60 },
        { x: 160, y: 60 },
        { x: 160, y: 100 },
        { x: 110, y: 100 },
      ],
    ]);
    ctx.state.getSelection = () =>
      targetSelection([{ kind: 'node', nodeId: instance.id }]);
    const pointer = { x: 150, y: 80 };
    const before = resolveAutoLayoutCanvasState(ctx, pointer);
    expect(before).not.toBeNull();
    const version = graph.getVersion();
    source.updateComponent(variant.id, 'children', {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        padding: { ...DEFAULT_FLEX_LAYOUT.padding, top: 24 },
      },
    });
    expect(graph.getVersion()).toBe(version);
    expect(
      resolveAutoLayoutCanvasState(ctx, pointer)?.geometry.paddingBands,
    ).not.toEqual(before?.geometry.paddingBands);
  });
});
