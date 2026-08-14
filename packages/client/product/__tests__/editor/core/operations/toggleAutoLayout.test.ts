import { nodeSceneTarget, nodeSceneTargets } from '@repo/engine/scene';
import { describe, it, expect, beforeEach } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { applyAutoLayout } from '@/features/editor/core/operations/applyAutoLayout';
import { toggleAutoLayout } from '@/features/editor/core/operations/toggleAutoLayout';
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
    expect(after.components.children!.layout).toBeTruthy();
    expect(after.components.children!.layout!.mode).toBe('vertical');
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
      layout: {
        mode: 'horizontal',
        primaryAxisAlign: 'min',
        crossAxisAlign: 'min',
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        gap: 0,
        itemReverseZIndex: false,
        widthSizing: 'fixed',
        heightSizing: 'fixed',
      },
    });
    scene.updateComponent(rect.id, 'layoutChild', {
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
    useSelectionStore.getState().select(nodeSceneTarget(frame.id));

    await toggleAutoLayoutFromSelection();

    const after = useSceneStore.getState().graph!.getNode(frame.id)!;
    expect(after.components.children!.layout).toBeNull();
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
    expect(wrapper.components.children!.layout).toBeTruthy();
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

  it('multi-selection of horizontally-arranged rects → horizontal layout, gap inferred, children sorted by x', async () => {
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
    const layout = wrapper.components.children!.layout!;

    expect(layout.mode).toBe('horizontal');
    expect(layout.gap).toBe(20);
    expect(layout.crossAxisAlign).toBe('min');
    expect([
      ...useSceneStore.getState().graph!.getChildIds(wrapper.id),
    ]).toEqual([r2.id, r3.id, r1.id]);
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
    const layout = wrapper.components.children!.layout!;
    expect(layout.mode).toBe('vertical');
    expect(layout.gap).toBe(20);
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

  it('infers cross-axis center alignment when items are vertically centered in horizontal layout', async () => {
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
    expect(wrapper.components.children!.layout!.crossAxisAlign).toBe('center');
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
    expect(after.components.children!.layout).toBeTruthy();
  });

  it('frame WITH layout → idempotent no-op (does NOT remove)', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    });
    scene.addNode(frame);
    await applyAutoLayout({ nodeIds: [frame.id] });
    const layoutBefore = useSceneStore.getState().graph!.getNode(frame.id)!
      .components.children!.layout;

    const r = await applyAutoLayout({ nodeIds: [frame.id] });
    expect(r.ok).toBe(true);
    expect(r.data!.frameIds).toEqual([frame.id]);

    const after = useSceneStore.getState().graph!.getNode(frame.id)!;
    expect(after.components.children!.layout).toEqual(layoutBefore);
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
    expect(wrapper.components.children!.layout).toBeTruthy();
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
        .layout,
    ).toBeTruthy();

    const r = await toggleAutoLayout({ nodeIds: [frame.id] });
    expect(r.ok).toBe(true);
    expect(
      useSceneStore.getState().graph!.getNode(frame.id)!.components.children!
        .layout,
    ).toBeNull();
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
        .layout,
    ).toBeTruthy();
  });

  it('mixed selection {frame_with_layout, primitive} → removes one, wraps other(s)', async () => {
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
    expect(r.ok).toBe(true);
    // framed frame had layout removed
    expect(
      useSceneStore.getState().graph!.getNode(framedLayout.id)!.components
        .children!.layout,
    ).toBeNull();
    // primitive was wrapped in a new auto-layout frame
    const newFrameId = r.data!.frameIds.find((id) => id !== framedLayout.id);
    expect(newFrameId).toBeDefined();
    const newFrame = useSceneStore.getState().graph!.getNode(newFrameId!)!;
    expect(newFrame.type).toBe('frame');
    expect(newFrame.components.children!.layout).toBeTruthy();
  });
});
