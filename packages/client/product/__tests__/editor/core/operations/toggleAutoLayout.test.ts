import { nodeSceneTarget, nodeSceneTargets } from '@repo/engine/scene';
import { describe, it, expect, beforeEach } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode, hasComponent } from '@repo/engine/nodes';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';
import { removeAutoLayout } from '@/features/editor/core/operations/removeAutoLayout';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
// Setup helper: bootstrap a frame WITH layout via the public applyAutoLayout op.
import { toggleAutoLayoutFromSelection } from '@/features/editor/core/operations/interactive/toggleAutoLayoutFromSelection';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';

let doc: WorkspaceDoc;

async function resetStores() {
  // Install a fresh WorkspaceDoc-backed SceneGraph before each test.
  // This is necessary for operations that use doc.atomic.
  doc = await WorkspaceTesting.open({
    workspaceId: `test-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  useSelectionStore.setState({ selection: createSceneSelection() });
}

describe('toggleAutoLayoutFromSelection', () => {
  beforeEach(async () => {
    await resetStores();
  });

  it('empty selection → no-op', async () => {
    const before = useSceneStore.getState().graph!.getVersion();
    await toggleAutoLayoutFromSelection();
    expect(useSceneStore.getState().graph!.getVersion()).toBe(before);
  });

  it('single frame without layout → adds default layout in place (no wrap)', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(frame);
    useSelectionStore.getState().select(nodeSceneTarget(frame.id));

    await toggleAutoLayoutFromSelection();

    const after = useSceneStore.getState().graph!.getNode(frame.id)!;
    expect(hasComponent(after, 'children')).toBe(true);
    expect(after.components.children!.flexLayout).toBeTruthy();
    expect(after.components.children!.flexLayout).toMatchObject({
      mode: 'flex',
      direction: 'horizontal',
      sizing: { horizontal: 'hug', vertical: 'hug' },
      distribution: { mode: 'packed', gap: 10 },
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
    });
    expect(
      sceneSelectionNodeIds(useSelectionStore.getState().selection).has(
        frame.id,
      ),
    ).toBe(true);
    expect(useSceneStore.getState().graph!.getRootIds()).toEqual([frame.id]);
  });

  it('single frame with layout → removes layout and child configs', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(frame);
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    scene.addNode(rect, frame.id);

    scene.updateComponent(frame.id, 'children', {
      flexLayout: DEFAULT_FLEX_LAYOUT,
    });
    scene.updateComponent(rect.id, 'layoutChild', {
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      participation: 'flow',
      bounds: { horizontal: {}, vertical: {} },
    });
    useSelectionStore.getState().select(nodeSceneTarget(frame.id));

    await toggleAutoLayoutFromSelection();

    const after = useSceneStore.getState().graph!.getNode(frame.id)!;
    expect(after.components.children!.flexLayout).toBeUndefined();
    const afterRect = useSceneStore.getState().graph!.getNode(rect.id)!;
    expect(afterRect.components.layoutChild).toBeUndefined();
  });

  it('single primitive → wraps in new frame with default auto-layout', async () => {
    const scene = useSceneStore.getState();
    const rect = createNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
    });
    scene.addNode(rect);
    useSelectionStore.getState().select(nodeSceneTarget(rect.id));

    await toggleAutoLayoutFromSelection();

    const rootIds = useSceneStore.getState().graph!.getRootIds();
    expect(rootIds).toHaveLength(1);
    const wrapperId = rootIds[0]!;
    expect(wrapperId).not.toBe(rect.id);

    const wrapper = useSceneStore.getState().graph!.getNode(wrapperId)!;
    expect(wrapper.type).toBe('frame');
    expect(wrapper.components.children!.flexLayout).toBeTruthy();
    expect([
      ...useSceneStore.getState().graph!.getChildIds(wrapper.id),
    ]).toEqual([rect.id]);
    expect(wrapper.components.transform).toMatchObject({
      x: 10,
      y: 20,
      width: 100,
      height: 50,
    });

    expect(
      sceneSelectionNodeIds(useSelectionStore.getState().selection).has(
        wrapperId,
      ),
    ).toBe(true);
  });

  it('multi-selection of horizontally-arranged rects → Auto spacing with paint order preserved', async () => {
    const scene = useSceneStore.getState();
    const r1 = createNode('rect', {
      transform: { x: 240, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const r2 = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const r3 = createNode('rect', {
      transform: { x: 120, y: 0, width: 100, height: 100, rotation: 0 },
    });
    scene.addNode(r1);
    scene.addNode(r2);
    scene.addNode(r3);
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets([r1.id, r2.id, r3.id]));

    await toggleAutoLayoutFromSelection();

    const rootIds = useSceneStore.getState().graph!.getRootIds();
    expect(rootIds).toHaveLength(1);
    const wrapper = useSceneStore.getState().graph!.getNode(rootIds[0]!)!;
    const layout = wrapper.components.children!.flexLayout!;

    expect(layout.direction).toBe('horizontal');
    expect(layout.distribution).toEqual({ mode: 'between', gap: 0 });
    expect(layout.alignment.vertical).toBe('start');
    expect([
      ...useSceneStore.getState().graph!.getChildIds(wrapper.id),
    ]).toEqual([r1.id, r2.id, r3.id]);
  });

  it('multi-selection of vertically-arranged rects → vertical layout', async () => {
    const scene = useSceneStore.getState();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 0, y: 70, width: 50, height: 50, rotation: 0 },
    });
    scene.addNode(a);
    scene.addNode(b);
    useSelectionStore.getState().setSelection(nodeSceneTargets([a.id, b.id]));

    await toggleAutoLayoutFromSelection();

    const wrapper = useSceneStore
      .getState()
      .graph!.getNode(useSceneStore.getState().graph!.getRootIds()[0]!)!;
    const layout = wrapper.components.children!.flexLayout!;
    expect(layout.direction).toBe('vertical');
    expect(layout.distribution).toEqual({ mode: 'between', gap: 0 });
  });

  it('multi-selection of mixed types (rect + text + ellipse) → wraps all', async () => {
    const scene = useSceneStore.getState();
    const r = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const t = createNode('text', {
      transform: { x: 70, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const e = createNode('ellipse', {
      transform: { x: 140, y: 0, width: 50, height: 50, rotation: 0 },
    });
    scene.addNode(r);
    scene.addNode(t);
    scene.addNode(e);
    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets([r.id, t.id, e.id]));

    await toggleAutoLayoutFromSelection();

    const rootIds = useSceneStore.getState().graph!.getRootIds();
    expect(rootIds).toHaveLength(1);
    const wrapper = useSceneStore.getState().graph!.getNode(rootIds[0]!)!;
    expect(
      useSceneStore.getState().graph!.getChildIds(wrapper.id),
    ).toHaveLength(3);
  });

  it('multi-selection with child of selected parent → only wraps top-level', async () => {
    const scene = useSceneStore.getState();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(parent);
    const child = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    scene.addNode(child, parent.id);
    const sibling = createNode('rect', {
      transform: { x: 250, y: 0, width: 50, height: 50, rotation: 0 },
    });
    scene.addNode(sibling);

    useSelectionStore
      .getState()
      .setSelection(nodeSceneTargets([parent.id, child.id, sibling.id]));

    await toggleAutoLayoutFromSelection();

    const rootIds = useSceneStore.getState().graph!.getRootIds();
    expect(rootIds).toHaveLength(1);
    const wrapper = useSceneStore.getState().graph!.getNode(rootIds[0]!)!;
    const wrapperChildren = useSceneStore
      .getState()
      .graph!.getChildIds(wrapper.id);
    expect(wrapperChildren).toHaveLength(2);
    expect(wrapperChildren).toContain(parent.id);
    expect(wrapperChildren).toContain(sibling.id);
  });

  it('preserves cross-axis centering when wrapping centered items', async () => {
    const scene = useSceneStore.getState();
    const a = createNode('rect', {
      transform: { x: 0, y: 25, width: 50, height: 50, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 70, y: 0, width: 50, height: 100, rotation: 0 },
    });
    scene.addNode(a);
    scene.addNode(b);
    useSelectionStore.getState().setSelection(nodeSceneTargets([a.id, b.id]));

    await toggleAutoLayoutFromSelection();

    const wrapper = useSceneStore
      .getState()
      .graph!.getNode(useSceneStore.getState().graph!.getRootIds()[0]!)!;
    expect(wrapper.components.children!.flexLayout!.alignment.vertical).toBe(
      'center',
    );
    expect(wrapper.components.children!.flexLayout).toMatchObject({
      alignment: { horizontal: 'start', vertical: 'center' },
    });
  });
});

// ─── applyAutoLayout (pure ADD semantic — never removes) ─────────────────────

describe('applyAutoLayout (pure ADD)', () => {
  beforeEach(async () => {
    await resetStores();
  });

  it('empty nodeIds → no-op', async () => {
    const r = await applyAutoLayout({ nodeIds: [] });
    expect(r.ok).toBe(true);
    expect(r.data!.frameIds).toHaveLength(0);
  });

  it('frame WITHOUT layout → adds default layout in place', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(frame);

    const r = await applyAutoLayout({ nodeIds: [frame.id] });
    expect(r.ok).toBe(true);
    expect(r.data!.frameIds).toEqual([frame.id]);
    const after = useSceneStore.getState().graph!.getNode(frame.id)!;
    expect(after.components.children!.flexLayout).toBeTruthy();
  });

  it('wraps instance roots but rejects changing their source-owned layout', async () => {
    const scene = useSceneStore.getState();
    const instance = createNode('frame', {
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: { properties: [] },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    scene.addNode(instance);
    const before = useSceneStore.getState().graph!.getNode(instance.id);

    const added = await applyAutoLayout({ nodeIds: [instance.id] });
    expect(added.ok).toBe(true);
    const after = useSceneStore.getState().graph!.getNode(instance.id)!;
    expect(after.parentId).toBe(added.data!.frameIds[0]);
    expect(after.components.children).toEqual(before!.components.children);
    expect(after.components.instance).toEqual(before!.components.instance);
    expect(after.components.instanceOverrides).toEqual(
      before!.components.instanceOverrides,
    );
    await expect(
      removeAutoLayout({ nodeIds: [instance.id] }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'restricted-by-instance' },
    });
    expect(useSceneStore.getState().graph!.getNode(instance.id)).toEqual(after);
  });

  it.each([
    ['group', { children: { clipContent: false } }, 'frame'],
    ['component', { componentVariant: { coordinates: {} } }, 'frame'],
    [
      'component set',
      { componentSet: { defaultVariantId: 'variant', variantAxes: [] } },
      'frame',
    ],
  ])(
    'applies layout to a %s in place and preserves its identity',
    async (_label, marker, expectedType) => {
      const scene = useSceneStore.getState();
      const host = createNode(_label === 'group' ? 'group' : 'frame', {
        transform: { x: 10, y: 20, width: 200, height: 100, rotation: 0 },
        ...marker,
      });
      const child = createNode(_label === 'component set' ? 'frame' : 'rect', {
        transform: { x: 30, y: 15, width: 40, height: 20, rotation: 0 },
        ...(_label === 'component set'
          ? { componentVariant: { coordinates: {} } }
          : {}),
      });
      scene.addNode(host);
      scene.addNode(child, host.id);
      if (_label === 'component set') {
        scene.updateComponent(host.id, 'componentSet', {
          defaultVariantId: child.id,
          variantAxes: [],
        });
      }

      const result = await applyAutoLayout({ nodeIds: [host.id] });

      expect(result, JSON.stringify(result)).toMatchObject({
        ok: true,
        data: { frameIds: [host.id] },
      });
      const after = useSceneStore.getState().graph!.getNode(host.id)!;
      expect(after.type).toBe(expectedType);
      expect(after.components.children?.flexLayout).toBeDefined();
      expect(useSceneStore.getState().graph!.getChildIds(host.id)).toEqual([
        child.id,
      ]);
      if ('componentVariant' in marker) {
        expect(after.components.componentVariant).toEqual(
          marker.componentVariant,
        );
      }
      if ('componentSet' in marker) {
        expect(after.components.componentSet).toMatchObject({
          defaultVariantId: child.id,
          variantAxes: [],
        });
      }
      expect(after.components.transform).toMatchObject({ x: 10, y: 20 });
      if (_label === 'group') {
        await doc.undo.undoAsync();
        const undone = useSceneStore.getState().graph!.getNode(host.id)!;
        expect(undone.type).toBe('group');
        expect(undone.components.children?.flexLayout).toBeUndefined();
      }
    },
  );

  it('preserves overlapping Component Set variants through absolute membership and reload', async () => {
    const scene = useSceneStore.getState();
    const set = createNode('frame', {
      transform: { x: 10, y: 20, width: 160, height: 100, rotation: 0 },
      componentSet: { defaultVariantId: 'pending', variantAxes: [] },
    });
    const first = createNode('frame', {
      transform: { x: 20, y: 20, width: 100, height: 50, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    const second = createNode('frame', {
      transform: { x: 21, y: 21, width: 100, height: 50, rotation: 0 },
      componentVariant: { coordinates: {} },
    });
    scene.addNode(set);
    scene.addNode(first, set.id);
    scene.addNode(second, set.id);
    scene.updateComponent(set.id, 'componentSet', {
      defaultVariantId: first.id,
      variantAxes: [],
    });
    const beforeFirst = scene.graph!.getNode(first.id)!.components.transform;
    const beforeSecond = scene.graph!.getNode(second.id)!.components.transform;

    await expect(applyAutoLayout({ nodeIds: [set.id] })).resolves.toMatchObject(
      { ok: true },
    );

    expect(scene.graph!.getNode(first.id)!.components.transform).toEqual(
      beforeFirst,
    );
    expect(scene.graph!.getNode(second.id)!.components.transform).toEqual(
      beforeSecond,
    );
    expect(
      scene.graph!.getNode(second.id)!.components.layoutChild?.participation,
    ).toBe('absolute');
    const reloaded = decodeNativeSceneSnapshot(
      encodeNativeSceneSnapshot(scene.graph!, [set.id]),
    );
    expect(reloaded.getNode(set.id)?.components.componentSet).toBeDefined();
    expect(
      reloaded.getNode(second.id)?.components.layoutChild?.participation,
    ).toBe('absolute');
    expect(reloaded.getNode(second.id)?.components.transform).toEqual(
      beforeSecond,
    );
  });

  it('frame WITH layout → idempotent no-op (does NOT remove)', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(frame);
    await applyAutoLayout({ nodeIds: [frame.id] });
    const layoutBefore = useSceneStore.getState().graph!.getNode(frame.id)!
      .components.children!.flexLayout;

    const r = await applyAutoLayout({ nodeIds: [frame.id] });
    expect(r.ok).toBe(true);
    expect(r.data!.frameIds).toEqual([frame.id]);

    const after = useSceneStore.getState().graph!.getNode(frame.id)!;
    expect(after.components.children!.flexLayout).toEqual(layoutBefore);
  });

  it('single primitive → wraps in new auto-layout frame', async () => {
    const scene = useSceneStore.getState();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    scene.addNode(rect);

    const r = await applyAutoLayout({ nodeIds: [rect.id] });
    expect(r.ok).toBe(true);
    expect(r.data!.frameIds).toHaveLength(1);
    const wrapperId = r.data!.frameIds[0]!;
    expect(wrapperId).not.toBe(rect.id);
    const wrapper = useSceneStore.getState().graph!.getNode(wrapperId)!;
    expect(wrapper.type).toBe('frame');
    expect(wrapper.components.children!.flexLayout).toBeTruthy();
  });

  it('multi → wraps ALL non-instances in one auto-layout frame', async () => {
    const scene = useSceneStore.getState();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
    });
    const b = createNode('rect', {
      transform: { x: 70, y: 0, width: 50, height: 50, rotation: 0 },
    });
    scene.addNode(a);
    scene.addNode(b);

    const r = await applyAutoLayout({ nodeIds: [a.id, b.id] });
    expect(r.ok).toBe(true);
    expect(r.data!.frameIds).toHaveLength(1);
    const wrapper = useSceneStore
      .getState()
      .graph!.getNode(r.data!.frameIds[0]!)!;
    const childIds = useSceneStore.getState().graph!.getChildIds(wrapper.id);
    expect(childIds).toHaveLength(2);
  });

  it('an explicit wrapped direction reflows every child and preserves paint order', async () => {
    const scene = useSceneStore.getState();
    const lowerLeft = createNode('rect', {
      transform: { x: 0, y: 100, width: 20, height: 20, rotation: 0 },
    });
    const upperRight = createNode('rect', {
      transform: { x: 100, y: 0, width: 20, height: 20, rotation: 0 },
    });
    scene.addNode(lowerLeft);
    scene.addNode(upperRight);

    const result = await applyAutoLayout({
      nodeIds: [lowerLeft.id, upperRight.id],
      config: { direction: 'vertical' },
    });

    const wrapper = useSceneStore
      .getState()
      .graph!.getNode(result.data!.frameIds[0]!)!;
    expect(wrapper.components.children?.flexLayout).toMatchObject({
      direction: 'vertical',
      distribution: { mode: 'between', gap: 0 },
    });
    expect(useSceneStore.getState().graph!.getChildIds(wrapper.id)).toEqual([
      lowerLeft.id,
      upperRight.id,
    ]);
    // Creation reflows the pair without silently excluding either child.
    expect(
      useSceneStore.getState().graph!.getNode(upperRight.id)!.components
        .layoutChild?.participation ?? 'flow',
    ).toBe('flow');
  });
});

// ─── toggleAutoLayout (dispatcher — add ↔ remove based on state) ─────────────

describe('toggleAutoLayout (dispatcher)', () => {
  beforeEach(async () => {
    await resetStores();
  });

  it('frame WITH layout → removes (toggle off)', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(frame);
    await applyAutoLayout({ nodeIds: [frame.id] });
    expect(
      useSceneStore.getState().graph!.getNode(frame.id)!.components.children!
        .flexLayout,
    ).toBeTruthy();

    const r = await toggleAutoLayout({ nodeIds: [frame.id] });
    expect(r.ok).toBe(true);
    expect(
      useSceneStore.getState().graph!.getNode(frame.id)!.components.children!
        .flexLayout,
    ).toBeUndefined();
  });

  it('frame WITHOUT layout → adds (toggle on, via applyAutoLayout)', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(frame);

    const r = await toggleAutoLayout({ nodeIds: [frame.id] });
    expect(r.ok).toBe(true);
    expect(
      useSceneStore.getState().graph!.getNode(frame.id)!.components.children!
        .flexLayout,
    ).toBeTruthy();
  });

  it('[AL-PROBE-096] mixed add/remove selection rejects atomically without changing either subgroup', async () => {
    const scene = useSceneStore.getState();
    const framedLayout = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(framedLayout);
    await applyAutoLayout({ nodeIds: [framedLayout.id] });
    const rect = createNode('rect', {
      transform: { x: 300, y: 0, width: 50, height: 50, rotation: 0 },
    });
    scene.addNode(rect);

    const r = await toggleAutoLayout({ nodeIds: [framedLayout.id, rect.id] });
    expect(r).toMatchObject({
      ok: false,
      error: { code: 'mixed-auto-layout-state' },
    });
    // The already-laid-out frame keeps its contract.
    expect(
      useSceneStore.getState().graph!.getNode(framedLayout.id)!.components
        .children!.flexLayout,
    ).toBeDefined();
    // The primitive remains the same unwrapped root.
    expect(
      useSceneStore.getState().graph!.getNode(rect.id)?.parentId,
    ).toBeNull();
    expect(useSceneStore.getState().graph!.getRootIds()).toEqual([
      framedLayout.id,
      rect.id,
    ]);
  });
});
