import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { renderWithDoc } from '../../../_test-utils';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout } from '@/features/editor/core/operations/removeAutoLayout';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  SceneGeometryProjection,
  materializeSceneGeometry,
} from '@repo/renderer';
import {
  createNode,
  componentFieldTarget,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  useSceneStore.setState({ graph: null } as never);
});

describe('autoLayout (canonical)', () => {
  async function creationScene() {
    const { doc } = await renderWithDoc(<div />);
    const graph = doc.getPages()[0]!.sceneGraph;
    useSceneStore.setState({ graph });
    const add = (node: BaseNode, parentId?: string) => {
      graph.addNode(node, parentId);
      return node.id;
    };
    return { doc, graph, add };
  }

  it('keeps an authored screen stable when enabling layout and growing the content', async () => {
    const { graph, add } = await creationScene();
    const screen = add(
      createNode('frame', {
        transform: { width: 1440, height: 900 },
      }),
    );
    const card = add(
      createNode('rect', {
        transform: { x: 24, y: 16, width: 96, height: 32 },
      }),
      screen,
    );
    expect((await applyAutoLayout({ nodeIds: [screen] })).ok).toBe(true);
    graph.updateComponent(card, 'transform', { width: 180, height: 72 });
    materializeSceneGeometry(graph, [screen]);
    expect(graph.getNode(screen)!.components.transform).toMatchObject({
      width: 1440,
      height: 900,
    });
    expect(graph.getNode(card)!.components.transform).toMatchObject({
      x: 24,
      y: 16,
      width: 180,
      height: 72,
    });
    expect(
      graph.getNode(screen)!.components.children!.flexLayout,
    ).toMatchObject({
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      padding: { left: 24, right: 24, top: 16, bottom: 16 },
    });
  });

  it('keeps the insets and free space of a frame without converting unselected descendants', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', {
        transform: { x: 700, y: 80, width: 500, height: 300 },
      }),
    );
    const inner = add(
      createNode('frame', {
        transform: { x: 99, y: 126, width: 100, height: 40 },
      }),
      host,
    );
    const leaf = add(
      createNode('rect', {
        transform: { x: 10, y: 10, width: 20, height: 10 },
      }),
      inner,
    );
    const appearance = graph.getNode(host)!.components.fills;
    const result = await applyAutoLayout({ nodeIds: [host] });
    expect(result.ok).toBe(true);
    expect(result.data?.frameIds).toEqual([host]);
    expect(graph.getNode(host)!.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      padding: { left: 99, right: 99, top: 126, bottom: 126 },
      distribution: { mode: 'packed', gap: 10 },
      wrap: false,
    });
    expect(graph.getNode(host)!.components.transform).toMatchObject({
      x: 700,
      y: 80,
      width: 500,
      height: 300,
    });
    expect(graph.getNode(host)!.components.fills).toEqual(appearance);
    expect(graph.getNode(host)!.components.children?.clipContent).toBe(true);
    expect(
      graph.getNode(inner)!.components.children?.flexLayout,
    ).toBeUndefined();
    expect(graph.getNode(inner)!.components.transform).toMatchObject({
      x: 99,
      y: 126,
      width: 100,
      height: 40,
    });
    expect(graph.getNode(leaf)!.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 20,
      height: 10,
    });
  });

  it('counts an inside stroke only once when enabling layout on a populated frame', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', {
        transform: { width: 300, height: 100 },
        strokes: {
          strokes: [
            {
              ...createDefaultStroke(),
              position: 'inside',
              weight: uniformValue(4),
            },
          ],
        },
      }),
    );
    const item = add(
      createNode('rect', {
        transform: { x: 24, y: 12, width: 60, height: 20 },
      }),
      host,
    );
    expect((await applyAutoLayout({ nodeIds: [host] })).ok).toBe(true);
    expect(graph.getNode(item)!.components.transform).toMatchObject({
      x: 24,
      y: 12,
    });
    expect(
      graph.getNode(host)!.components.children!.flexLayout?.padding,
    ).toEqual({ left: 20, right: 20, top: 8, bottom: 8 });
  });

  it('wraps a text label with one big nudge of padding without moving the label', async () => {
    const { graph, add } = await creationScene();
    const text = createNode('text', {
      transform: { x: 100, y: 80, width: 64, height: 20 },
    });
    text.components.text!.autoResize = 'fixed';
    const label = add(text);
    const result = await applyAutoLayout({ nodeIds: [label] });
    expect(result.ok).toBe(true);
    const button = graph.getNode(result.data!.frameIds[0]!)!;
    expect(button.components.transform).toMatchObject({
      x: 90,
      y: 70,
      width: 84,
      height: 40,
    });
    expect(button.components.children?.flexLayout).toMatchObject({
      sizing: { horizontal: 'hug', vertical: 'hug' },
      padding: { left: 10, right: 10, top: 10, bottom: 10 },
    });
    expect(graph.getNode(label)!.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 64,
      height: 20,
    });
  });

  it('wraps a single primitive with Hug and padding and no paint or clipping', async () => {
    const { graph, add } = await creationScene();
    const child = add(
      createNode('rect', {
        transform: { x: 10, y: 20, width: 30, height: 40 },
      }),
    );
    const result = await applyAutoLayout({ nodeIds: [child] });
    expect(result.ok).toBe(true);
    const wrapperId = result.data!.frameIds[0]!;
    expect(wrapperId).not.toBe(child);
    const wrapper = graph.getNode(wrapperId)!;
    expect(wrapper.components.children).toMatchObject({
      clipContent: false,
      flexLayout: {
        direction: 'horizontal',
        sizing: { horizontal: 'hug', vertical: 'hug' },
        distribution: { mode: 'packed', gap: 10 },
        padding: { top: 10, right: 10, bottom: 10, left: 10 },
      },
    });
    expect(wrapper.components.fills?.fills ?? []).toEqual([]);
    expect(wrapper.components.transform).toMatchObject({
      x: 0,
      y: 10,
      width: 50,
      height: 60,
    });
    expect(graph.getNode(child)!.parentId).toBe(wrapperId);
    expect(graph.getNode(child)!.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 30,
      height: 40,
    });
  });

  it.each([
    {
      direction: 'horizontal',
      axis: 'x',
      width: 160,
      height: 20,
    },
    {
      direction: 'vertical',
      axis: 'y',
      width: 20,
      height: 160,
    },
  ] as const)(
    'spaces unequal gaps by their mean, keeping the outer children and the size, on the $direction axis',
    async (sample) => {
      const { graph, add } = await creationScene();
      const ids = [0, 40, 140].map((offset) =>
        add(
          createNode('rect', {
            transform: {
              x: sample.axis === 'x' ? offset : 0,
              y: sample.axis === 'y' ? offset : 0,
              width: 20,
              height: 20,
            },
          }),
        ),
      );
      const result = await applyAutoLayout({ nodeIds: ids });
      expect(result.ok).toBe(true);
      const wrapper = graph.getNode(result.data!.frameIds[0]!)!;
      expect(wrapper.components.children?.flexLayout).toMatchObject({
        direction: sample.direction,
        sizing: {
          horizontal: sample.direction === 'vertical' ? 'fixed' : 'hug',
          vertical: 'hug',
        },
        distribution: { mode: 'packed', gap: 50 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        wrap: false,
      });
      expect(wrapper.components.transform).toMatchObject({
        width: sample.width,
        height: sample.height,
      });
      expect(
        ids.map((id) => graph.getNode(id)!.components.transform[sample.axis]),
      ).toEqual([0, 70, 140]);
    },
  );

  it('keeps opposite edges of a toolbar on resize when layout is enabled after adding both actions', async () => {
    const { graph, add } = await creationScene();
    const bar = add(
      createNode('frame', { transform: { width: 360, height: 56 } }),
    );
    const right = add(
      createNode('rect', {
        transform: { x: 312, y: 12, width: 32, height: 32 },
      }),
      bar,
    );
    const left = add(
      createNode('rect', {
        transform: { x: 16, y: 12, width: 80, height: 32 },
      }),
      bar,
    );
    expect((await applyAutoLayout({ nodeIds: [bar] })).ok).toBe(true);
    expect(graph.getNode(bar)!.components.children?.flexLayout).toMatchObject({
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      distribution: { mode: 'between', gap: 216 },
    });
    expect(graph.getChildIds(bar)).toEqual([left, right]);
    graph.updateComponent(bar, 'transform', { width: 480 });
    materializeSceneGeometry(graph, [bar]);
    expect(graph.getNode(left)!.components.transform.x).toBe(16);
    expect(graph.getNode(right)!.components.transform.x).toBe(432);
  });

  it('preserves the overlap and paint order of a reversed row of avatars', async () => {
    const { graph, add } = await creationScene();
    const ids = [20, 10, 0].map((x) =>
      add(
        createNode('rect', { transform: { x, y: 0, width: 20, height: 20 } }),
      ),
    );
    const result = await applyAutoLayout({ nodeIds: ids });
    expect(result.ok).toBe(true);
    const wrapper = graph.getNode(result.data!.frameIds[0]!)!;
    expect(wrapper.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      distribution: { mode: 'packed', gap: -10 },
      stacking: 'first-on-top',
    });
    expect(wrapper.components.transform).toMatchObject({
      width: 40,
      height: 20,
    });
    expect(ids.map((id) => graph.getNode(id)!.components.transform.x)).toEqual([
      20, 10, 0,
    ]);
  });

  it('clamps overflowing existing-host padding at zero and includes all flow children', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', { transform: { width: 100, height: 100 } }),
    );
    const child = add(
      createNode('rect', {
        transform: { x: -10, y: -20, width: 140, height: 150 },
      }),
      host,
    );
    expect((await applyAutoLayout({ nodeIds: [host] })).ok).toBe(true);
    expect(graph.getNode(host)!.components.children?.flexLayout).toMatchObject({
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(graph.getNode(host)!.components.transform).toMatchObject({
      width: 100,
      height: 100,
    });
    expect(graph.getNode(child)!.components.transform).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(
      graph.getNode(child)!.components.layoutChild?.participation ?? 'flow',
    ).toBe('flow');
  });

  it('keeps a full-frame background behind the content when enabling layout', async () => {
    const { graph, add, doc } = await creationScene();
    const host = add(
      createNode('frame', { transform: { width: 400, height: 300 } }),
    );
    const backdrop = add(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 400, height: 300 },
      }),
      host,
    );
    const items = [80, 20].map((y) =>
      add(
        createNode('rect', {
          transform: { x: 24, y, width: 180, height: 40 },
        }),
        host,
      ),
    );
    const before = encodeNativeSceneSnapshot(graph, [host]);
    doc.undo.stopCapturing();
    expect((await applyAutoLayout({ nodeIds: [host] })).ok).toBe(true);
    expect(graph.getNode(backdrop)!.components.layoutChild?.participation).toBe(
      'absolute',
    );
    expect(graph.getNode(backdrop)!.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 400,
      height: 300,
    });
    expect(graph.getChildIds(host)).toEqual([backdrop, items[1], items[0]]);
    expect(
      items.map((id) => graph.getNode(id)!.components.transform.y),
    ).toEqual([80, 20]);
    await doc.undo.undoAsync();
    expect(encodeNativeSceneSnapshot(graph, [host])).toEqual(before);
  });

  it('keeps complete rows of tiles in reading order with both original gaps', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', { transform: { width: 140, height: 100 } }),
    );
    const tiles = [
      [80, 60],
      [10, 10],
      [10, 60],
      [80, 10],
    ].map(([x, y]) =>
      add(
        createNode('rect', { transform: { x, y, width: 50, height: 30 } }),
        host,
      ),
    );
    const before = tiles.map((id) => graph.getNode(id)!.components.transform);
    expect((await applyAutoLayout({ nodeIds: [host] })).ok).toBe(true);
    expect(graph.getChildIds(host)).toEqual([
      tiles[1],
      tiles[3],
      tiles[2],
      tiles[0],
    ]);
    expect(tiles.map((id) => graph.getNode(id)!.components.transform)).toEqual(
      before,
    );
    expect(graph.getNode(host)!.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      wrap: true,
      distribution: { mode: 'packed', gap: 20 },
      counterAxis: { gap: 20 },
    });
  });

  it('keeps an ambiguous grid horizontal and never infers Wrap or Absolute', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', { transform: { width: 100, height: 100 } }),
    );
    const ids = [
      [0, 0],
      [40, 0],
      [0, 40],
      [49, 40],
    ].map(([x, y]) =>
      add(
        createNode('rect', {
          transform: { x, y, width: 20, height: 20 },
        }),
        host,
      ),
    );
    expect((await applyAutoLayout({ nodeIds: [host] })).ok).toBe(true);
    expect(graph.getNode(host)!.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      wrap: false,
    });
    for (const id of ids)
      expect(
        graph.getNode(id)!.components.layoutChild?.participation ?? 'flow',
      ).toBe('flow');
  });

  it('retains a recognizable common cross-axis center alignment', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', { transform: { width: 100, height: 100 } }),
    );
    const a = add(
      createNode('rect', { transform: { x: 0, y: 10, width: 20, height: 20 } }),
      host,
    );
    const b = add(
      createNode('rect', { transform: { x: 40, y: 0, width: 20, height: 40 } }),
      host,
    );
    expect((await applyAutoLayout({ nodeIds: [host] })).ok).toBe(true);
    expect(graph.getNode(host)!.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      alignment: { vertical: 'center' },
    });
    // The frame keeps its size: the remaining insets become end padding.
    expect(graph.getNode(host)!.components.transform).toMatchObject({
      width: 100,
      height: 100,
    });
    expect(graph.getNode(a)!.components.transform.y).toBe(10);
    expect(graph.getNode(b)!.components.transform.y).toBe(0);
  });

  it('keeps explicit Fixed sizing, Wrap and numeric spacing overrides', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', { transform: { width: 200, height: 100 } }),
    );
    add(createNode('rect', { transform: { width: 30, height: 20 } }), host);
    expect(
      (
        await applyAutoLayout({
          nodeIds: [host],
          config: {
            direction: 'vertical',
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            wrap: true,
            distribution: { mode: 'packed', gap: 17 },
          },
        })
      ).ok,
    ).toBe(true);
    expect(graph.getNode(host)!.components.children?.flexLayout).toMatchObject({
      direction: 'vertical',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      wrap: true,
      distribution: { mode: 'packed', gap: 17 },
    });
    expect(graph.getNode(host)!.components.transform).toMatchObject({
      width: 200,
      height: 100,
    });
  });

  it('applies independently per immediate parent and publishes one reversible action', async () => {
    const { doc, graph, add } = await creationScene();
    const a = add(
      createNode('frame', { transform: { width: 300, height: 100 } }),
    );
    const b = add(
      createNode('frame', { transform: { x: 400, width: 100, height: 100 } }),
    );
    const first = add(
      createNode('rect', {
        transform: { x: 10, y: 10, width: 20, height: 20 },
      }),
      a,
    );
    const second = add(
      createNode('rect', {
        transform: { x: 80, y: 10, width: 20, height: 20 },
      }),
      a,
    );
    const singleton = add(
      createNode('frame', {
        transform: { x: 10, y: 10, width: 40, height: 40 },
      }),
      b,
    );
    const before = encodeNativeSceneSnapshot(graph, [a, b]);
    doc.undo.stopCapturing();
    const undoCount = doc.undo.undoStackLength;
    const result = await applyAutoLayout({
      nodeIds: [first, second, singleton],
    });
    expect(result.ok).toBe(true);
    expect(result.data!.frameIds).toHaveLength(2);
    const [wrapper] = result.data!.frameIds;
    expect(graph.getNode(wrapper!)!.parentId).toBe(a);
    expect(graph.getNode(wrapper!)!.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 90,
      height: 20,
    });
    expect(graph.getNode(singleton)!.parentId).toBe(b);
    expect(
      graph.getNode(singleton)!.components.children?.flexLayout,
    ).toMatchObject({
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
    });
    expect(graph.getNode(a)!.components.children?.flexLayout).toBeUndefined();
    expect(graph.getNode(b)!.components.children?.flexLayout).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(undoCount + 1);
    const after = encodeNativeSceneSnapshot(graph, [a, b]);
    await doc.undo.undoAsync();
    expect(encodeNativeSceneSnapshot(graph, [a, b])).toEqual(before);
    await doc.undo.redoAsync();
    expect(encodeNativeSceneSnapshot(graph, [a, b])).toEqual(after);
    expect(
      encodeNativeSceneSnapshot(decodeNativeSceneSnapshot(after), [a, b]),
    ).toEqual(after);
  });

  it('normalizes selected ancestors and keeps ADD idempotent unless wrapping is requested', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', { transform: { width: 100, height: 100 } }),
    );
    const child = add(
      createNode('rect', {
        transform: { x: 10, y: 10, width: 20, height: 20 },
      }),
      host,
    );
    expect(
      (await applyAutoLayout({ nodeIds: [child, host] })).data?.frameIds,
    ).toEqual([host]);
    const inner = encodeNativeSceneSnapshot(graph, [host]);
    expect((await applyAutoLayout({ nodeIds: [host] })).data?.frameIds).toEqual(
      [host],
    );
    expect(encodeNativeSceneSnapshot(graph, [host])).toEqual(inner);
    const result = await applyAutoLayout({
      nodeIds: [host],
      wrapExistingAutoLayout: true,
    });
    expect(result.ok).toBe(true);
    expect(result.data!.frameIds[0]).not.toBe(host);
    expect(graph.getNode(host)!.parentId).toBe(result.data!.frameIds[0]);
    expect(graph.getNode(host)!.components.children).toEqual(
      decodeNativeSceneSnapshot(inner).getNode(host)!.components.children,
    );
  });

  it('skips protected targets while applying eligible targets and leaves an all-protected request untouched', async () => {
    const { doc, graph, add } = await creationScene();
    const slice = add(createNode('slice'));
    const rect = add(
      createNode('rect', { transform: { width: 20, height: 20 } }),
    );
    const protectedBefore = graph.getNode(slice);
    const result = await applyAutoLayout({ nodeIds: [slice, rect] });
    expect(result.ok).toBe(true);
    expect(result.data!.frameIds).toHaveLength(1);
    expect(graph.getNode(rect)!.parentId).toBe(result.data!.frameIds[0]);
    expect(graph.getNode(slice)).toEqual(protectedBefore);
    doc.undo.stopCapturing();
    const undoCount = doc.undo.undoStackLength;
    expect(await applyAutoLayout({ nodeIds: [slice, 'missing'] })).toEqual({
      ok: true,
      data: { frameIds: [] },
    });
    expect(doc.undo.undoStackLength).toBe(undoCount);
  });

  it('wraps a concrete instance without changing its source-owned components', async () => {
    const { graph, add } = await creationScene();
    const set = add(
      createNode('frame', {
        componentSet: { defaultVariantId: 'contract-variant', variantAxes: [] },
      }),
    );
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { width: 80, height: 40 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          distribution: { mode: 'packed', gap: 17 },
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
        },
      },
    });
    variant.id = 'contract-variant';
    add(variant, set);
    add(
      createNode('rect', {
        transform: { x: 10, y: 10, width: 60, height: 20 },
        layoutChild: DEFAULT_FLEX_ITEM_LAYOUT,
      }),
      variant.id,
    );
    const sourceBefore = encodeNativeSceneSnapshot(graph, [set]);
    const instance = add(
      createNode('frame', {
        instance: { componentSetId: set, variantId: variant.id },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: componentFieldTarget('appearance', ['opacity']),
              value: { kind: 'value', value: 0.7 },
            },
          ],
        },
        transform: { x: 300, y: 100, width: 80, height: 40 },
      }),
    );
    const before = graph.getNode(instance)!;
    const result = await applyAutoLayout({ nodeIds: [instance] });
    expect(result.ok).toBe(true);
    expect(result.data!.frameIds).toHaveLength(1);
    expect(result.data!.frameIds[0]).not.toBe(instance);
    const after = graph.getNode(instance)!;
    expect(after.parentId).toBe(result.data!.frameIds[0]);
    expect(after.components.instance).toEqual(before.components.instance);
    expect(after.components.instanceOverrides).toEqual(
      before.components.instanceOverrides,
    );
    expect(after.components.children).toEqual(before.components.children);
    expect(encodeNativeSceneSnapshot(graph, [set])).toEqual(sourceBefore);
    expect(after.components.transform).toMatchObject({
      x: 10,
      y: 10,
      width: 80,
      height: 40,
    });
  });

  it('rolls back the first parent scope when materializing a later scope fails', async () => {
    const { doc, graph, add } = await creationScene();
    const parents = [0, 200].map((x) =>
      add(createNode('frame', { transform: { x, width: 100, height: 100 } })),
    );
    const children = parents.map((parent) =>
      add(
        createNode('frame', {
          transform: { x: 10, y: 10, width: 40, height: 40 },
        }),
        parent,
      ),
    );
    const before = encodeNativeSceneSnapshot(graph, parents);
    doc.undo.stopCapturing();
    const undoCount = doc.undo.undoStackLength;
    const original = SceneGeometryProjection.prototype.project;
    vi.spyOn(SceneGeometryProjection.prototype, 'project')
      .mockImplementationOnce(original)
      .mockImplementationOnce(() => {
        throw new Error('second scope projection failed');
      });
    const result = await applyAutoLayout({ nodeIds: children });
    expect(result.ok).toBe(false);
    expect(encodeNativeSceneSnapshot(graph, parents)).toEqual(before);
    expect(doc.undo.undoStackLength).toBe(undoCount);
  });

  it('applies explicit padding minimums to an empty Hug host', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', {
        transform: { x: 100, y: 200, width: 70, height: 50 },
      }),
    );
    expect(
      (
        await applyAutoLayout({
          nodeIds: [host],
          config: {
            sizing: { horizontal: 'hug', vertical: 'hug' },
            padding: { top: 100, right: 100, bottom: 100, left: 100 },
          },
        })
      ).ok,
    ).toBe(true);
    expect(
      graph.getNode(host)!.components.children?.flexLayout?.sizing,
    ).toEqual({ horizontal: 'hug', vertical: 'hug' });
    expect(graph.getNode(host)!.components.transform).toMatchObject({
      x: 100,
      y: 200,
      width: 200,
      height: 200,
    });
  });

  it('measures transparent flow but excludes hidden and explicitly Absolute children from creation', async () => {
    const { graph, add } = await creationScene();
    const host = add(
      createNode('frame', { transform: { width: 500, height: 300 } }),
    );
    const transparent = add(
      createNode('rect', {
        transform: { x: 99, y: 126, width: 100, height: 40 },
        appearance: { opacity: 0 },
      }),
      host,
    );
    const hidden = add(
      createNode('rect', {
        transform: { x: -100, y: -100, width: 1000, height: 1000 },
        appearance: { visible: false },
      }),
      host,
    );
    const absolute = add(
      createNode('rect', {
        transform: { x: -50, y: -50, width: 500, height: 500 },
        layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
      }),
      host,
    );
    const excluded = [hidden, absolute].map((id) => graph.getNode(id));
    expect((await applyAutoLayout({ nodeIds: [host] })).ok).toBe(true);
    expect(graph.getNode(host)!.components.transform).toMatchObject({
      width: 500,
      height: 300,
    });
    expect(graph.getNode(transparent)!.components.appearance.opacity).toBe(0);
    expect([hidden, absolute].map((id) => graph.getNode(id))).toEqual(excluded);
  });

  it.each(['hidden', 'absolute', 'deleted'] as const)(
    'remembers empty dimensions after the last child is %s and resumes Hug on return',
    async (kind) => {
      const { graph, add } = await creationScene();
      const host = add(
        createNode('frame', { transform: { width: 100, height: 100 } }),
      );
      const child = add(
        createNode('rect', {
          transform: { x: 10, y: 10, width: 50, height: 30 },
        }),
        host,
      );
      expect(
        (
          await applyAutoLayout({
            nodeIds: [host],
            config: { sizing: { horizontal: 'hug', vertical: 'hug' } },
          })
        ).ok,
      ).toBe(true);
      const saved = graph.getNode(child)!;
      if (kind === 'hidden')
        graph.updateComponent(child, 'appearance', { visible: false });
      else if (kind === 'absolute')
        graph.updateComponent(child, 'layoutChild', {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          participation: 'absolute',
        });
      else graph.removeNode(child);
      materializeSceneGeometry(graph, [host]);
      expect(graph.getNode(host)!.components.transform).toMatchObject({
        width: 100,
        height: 100,
      });
      if (kind === 'deleted') graph.addNode(saved, host);
      else if (kind === 'hidden')
        graph.updateComponent(child, 'appearance', { visible: true });
      else
        graph.updateComponent(child, 'layoutChild', { participation: 'flow' });
      graph.updateComponent(child, 'transform', { width: 80 });
      materializeSceneGeometry(graph, [host]);
      // Padding 10 / 40 / 10 / 60 around the 80 × 30 child.
      expect(graph.getNode(host)!.components.transform).toMatchObject({
        width: 130,
        height: 100,
      });
      expect(
        graph.getNode(host)!.components.children?.flexLayout?.sizing,
      ).toEqual({ horizontal: 'hug', vertical: 'hug' });
    },
  );

  it('applyAutoLayout on an empty frame keeps its size when the first child arrives', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const result = await applyAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(result.ok).toBe(true);

    const node = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(node.components.children?.flexLayout).toMatchObject({
      mode: 'flex',
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      distribution: { mode: 'packed', gap: 10 },
      wrap: false,
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
    });
    const child = createNode('rect', { transform: { width: 60, height: 40 } });
    page.sceneGraph.addNode(child, f.data!.nodeId);
    materializeSceneGeometry(page.sceneGraph, [f.data!.nodeId]);
    expect(
      page.sceneGraph.getNode(child.id)!.components.transform,
    ).toMatchObject({ x: 10, y: 10 });
    expect(
      page.sceneGraph.getNode(f.data!.nodeId)!.components.transform,
    ).toMatchObject({
      width: 200,
      height: 200,
    });
  });

  it('applyAutoLayout merges overrides from config', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });

    await applyAutoLayout({
      nodeIds: [f.data!.nodeId],
      config: { direction: 'horizontal' },
    });

    const node = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(node.components.children?.flexLayout?.direction).toBe('horizontal');
  });

  it('[AL-PROPERTY-018] creates and removes current Flex in one undo step each', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 150, height: 100, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: frame.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 90, y: 30, width: 20, height: 10, rotation: 0 },
        },
      } as never,
    });
    doc.undo.stopCapturing();
    const beforeCreate = doc.undo.undoStackLength;

    await applyAutoLayout({ nodeIds: [frame.data!.nodeId] });

    expect(doc.undo.undoStackLength).toBe(beforeCreate + 1);
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeDefined();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 150,
      height: 100,
    });
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({
      x: 90,
      y: 30,
    });
    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeUndefined();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 150,
      height: 100,
    });
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({
      x: 90,
      y: 30,
    });
    await doc.undo.redoAsync();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeDefined();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.transform,
    ).toMatchObject({
      width: 150,
      height: 100,
    });

    doc.undo.stopCapturing();
    const beforeRemove = doc.undo.undoStackLength;
    await removeAutoLayout({ nodeIds: [frame.data!.nodeId] });
    expect(doc.undo.undoStackLength).toBe(beforeRemove + 1);
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeUndefined();
    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeDefined();
  });

  it('rolls back source semantics when current geometry materialization fails', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 150, height: 100, rotation: 0 },
        },
      } as never,
    });
    await insertNode({
      parentId: frame.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 30, y: 20, width: 20, height: 10, rotation: 0 },
        },
      } as never,
    });
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;
    vi.spyOn(
      SceneGeometryProjection.prototype,
      'project',
    ).mockImplementationOnce(() => {
      throw new Error('projection failed');
    });

    const result = await applyAutoLayout({ nodeIds: [frame.data!.nodeId] });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'apply-auto-layout-failed' },
    });
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('re-enables from current child geometry instead of restoring removed semantics', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
        },
      } as never,
    });
    const inferredTransforms = [
      { x: 10, y: 110, width: 100, height: 80, rotation: 0 },
      { x: 160, y: 110, width: 100, height: 80, rotation: 0 },
      { x: 280, y: 110, width: 110, height: 80, rotation: 0 },
    ];
    const childIds: string[] = [];
    for (const transform of inferredTransforms) {
      const child = await insertNode({
        parentId: frame.data!.nodeId,
        node: { type: 'rect', components: { transform } } as never,
      });
      childIds.push(child.data!.nodeId);
    }

    await applyAutoLayout({
      nodeIds: [frame.data!.nodeId],
      config: {
        direction: 'vertical',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        distribution: { mode: 'packed', gap: 99 },
      },
    });
    await removeAutoLayout({ nodeIds: [frame.data!.nodeId] });
    inferredTransforms.forEach((transform, index) =>
      page.sceneGraph.updateComponent(childIds[index]!, 'transform', transform),
    );
    doc.undo.stopCapturing();
    const beforeReenable = JSON.stringify(
      encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
    );
    const undoBeforeReenable = doc.undo.undoStackLength;

    const reenableResult = await applyAutoLayout({
      nodeIds: [frame.data!.nodeId],
    });

    expect(reenableResult.ok).toBe(true);
    expect(doc.undo.undoStackLength).toBe(undoBeforeReenable + 1);

    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toMatchObject({
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      distribution: { mode: 'packed', gap: 35 },
      padding: { top: 110, right: 0, bottom: 110, left: 10 },
    });
    for (const [index, id] of childIds.entries()) {
      expect(page.sceneGraph.getNode(id)!.components.transform).toEqual({
        ...inferredTransforms[index],
        x: [10, 145, 280][index],
      });
    }
    const afterReenable = JSON.stringify(
      encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
    );

    await doc.undo.undoAsync();
    expect(
      JSON.stringify(
        encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
      ),
    ).toBe(beforeReenable);

    await doc.undo.redoAsync();
    expect(
      JSON.stringify(
        encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
      ),
    ).toBe(afterReenable);

    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
    );
    expect(
      JSON.stringify(encodeNativeSceneSnapshot(reloaded, [frame.data!.nodeId])),
    ).toBe(afterReenable);
  });

  it('removeAutoLayout strips layout config and layoutChild from children', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: f.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    // Add layout and a layoutChild component on the child
    await applyAutoLayout({ nodeIds: [f.data!.nodeId] });
    page.sceneGraph.updateComponent(child.data!.nodeId, 'layoutChild', {
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });

    const removeResult = await removeAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(removeResult.ok).toBe(true);

    const frameNode = page.sceneGraph.getNode(f.data!.nodeId)!;
    expect(frameNode.components.children?.flexLayout).toBeUndefined();

    const childNode = page.sceneGraph.getNode(child.data!.nodeId)!;
    expect(childNode.components.layoutChild).toBeUndefined();
  });

  it('removeAutoLayout materializes the resolved current geometry before stripping semantics', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: frame.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 99, y: 44, width: 50, height: 30, rotation: 0 },
        },
      } as never,
    });
    page.sceneGraph.updateComponent(frame.data!.nodeId, 'children', {
      clipContent: true,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 0 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 12, right: 10, bottom: 12, left: 10 },
        strokesIncludedInLayout: true,
      },
    });
    page.sceneGraph.updateComponent(child.data!.nodeId, 'layoutChild', {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });

    await removeAutoLayout({ nodeIds: [frame.data!.nodeId] });

    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.transform,
    ).toEqual({
      x: 10,
      y: 12,
      width: 50,
      height: 30,
      rotation: 0,
    });
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeUndefined();
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.layoutChild,
    ).toBeUndefined();
    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(page.sceneGraph, [frame.data!.nodeId]),
    );
    expect(
      reloaded.getNode(frame.data!.nodeId)?.components.children?.flexLayout,
    ).toBeUndefined();
    expect(
      reloaded.getNode(child.data!.nodeId)?.components.transform,
    ).toMatchObject({ x: 10, y: 12 });
  });

  it('rolls back removal when current geometry materialization fails', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);
    const frame = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
        },
      } as never,
    });
    const child = await insertNode({
      parentId: frame.data!.nodeId,
      node: {
        type: 'rect',
        components: {
          transform: { x: 10, y: 10, width: 30, height: 20, rotation: 0 },
        },
      } as never,
    });
    await applyAutoLayout({ nodeIds: [frame.data!.nodeId] });
    page.sceneGraph.updateComponent(child.data!.nodeId, 'layoutChild', {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });
    doc.undo.stopCapturing();
    const undoBefore = doc.undo.undoStackLength;
    vi.spyOn(
      SceneGeometryProjection.prototype,
      'project',
    ).mockImplementationOnce(() => {
      throw new Error('projection failed');
    });

    const result = await removeAutoLayout({
      nodeIds: [frame.data!.nodeId],
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'remove-auto-layout-failed' },
    });
    expect(
      page.sceneGraph.getNode(frame.data!.nodeId)?.components.children
        ?.flexLayout,
    ).toBeDefined();
    expect(
      page.sceneGraph.getNode(child.data!.nodeId)?.components.layoutChild,
    ).toBeDefined();
    expect(doc.undo.undoStackLength).toBe(undoBefore);
  });

  it('toggleAutoLayout flips state on then off (single frame)', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'frame',
        components: {
          transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        },
      } as never,
    });

    // Toggle on
    const on = await toggleAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(on.ok).toBe(true);
    expect(
      page.sceneGraph.getNode(f.data!.nodeId)!.components.children?.flexLayout,
    ).toBeDefined();

    // Toggle off
    const off = await toggleAutoLayout({ nodeIds: [f.data!.nodeId] });
    expect(off.ok).toBe(true);
    expect(
      page.sceneGraph.getNode(f.data!.nodeId)!.components.children?.flexLayout,
    ).toBeUndefined();
  });

  it('toggleAutoLayout wraps a single primitive in a new auto-layout frame', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const r = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });

    const result = await toggleAutoLayout({ nodeIds: [r.data!.nodeId] });
    expect(result.ok).toBe(true);
    expect(result.data!.frameIds).toHaveLength(1);
    const wrapper = page.sceneGraph.getNode(result.data!.frameIds[0]!)!;
    expect(wrapper.type).toBe('frame');
    expect(wrapper.components.children?.flexLayout).toBeDefined();
    expect(wrapper.components.children?.flexLayout).toMatchObject({
      direction: 'horizontal',
      sizing: { horizontal: 'hug', vertical: 'hug' },
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
    });
    expect(wrapper.components.transform).toMatchObject({
      width: 70,
      height: 70,
    });
    expect(
      page.sceneGraph.getNode(r.data!.nodeId)?.components.layoutChild
        ?.sizing ?? { horizontal: 'fixed', vertical: 'fixed' },
    ).toMatchObject({
      horizontal: 'fixed',
      vertical: 'fixed',
    });
    expect(
      page.sceneGraph.getNode(r.data!.nodeId)?.components.transform,
    ).toMatchObject({ x: 10, y: 10, width: 50, height: 50 });
  });

  it('toggleAutoLayout no-ops on empty / unknown nodeIds', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    useSceneStore.setState({ graph: page.sceneGraph } as never);

    const empty = await toggleAutoLayout({ nodeIds: [] });
    expect(empty.ok).toBe(true);
    expect(empty.data!.frameIds).toHaveLength(0);

    const unknown = await toggleAutoLayout({ nodeIds: ['nonexistent'] });
    expect(unknown.ok).toBe(true);
    expect(unknown.data!.frameIds).toHaveLength(0);
  });
});
