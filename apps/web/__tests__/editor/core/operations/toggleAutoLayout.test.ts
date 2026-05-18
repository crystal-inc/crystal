import { describe, it, expect, beforeEach } from 'vitest';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { toggleAutoLayoutFromSelection } from '@/features/editor/core/operations/interactive/toggleAutoLayoutFromSelection';

function resetStores() {
  // Install a fresh Y.Doc-backed SceneGraph before each test — production
  // `useSceneStore` starts with `graph: null` until `attachSceneGraph` fires
  // from `useBootstrapWorkspace`, so direct-unit tests have to seed it.
  const graph = WorkspaceTesting.createStandaloneSceneGraph();
  useSceneStore.setState({
    graph,
    version: 0,
    structuralVersion: 0,
  });
  useSelectionStore.setState({ selectedIds: new Set() });
}

describe('toggleAutoLayoutFromSelection', () => {
  beforeEach(() => {
    resetStores();
  });

  it('empty selection → no-op', async () => {
    const before = useSceneStore.getState().graph.getVersion();
    await toggleAutoLayoutFromSelection();
    expect(useSceneStore.getState().graph.getVersion()).toBe(before);
  });

  it('single frame without layout → adds default layout in place (no wrap)', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    scene.addNode(frame);
    useSelectionStore.getState().select(frame.id);

    await toggleAutoLayoutFromSelection();

    const after = useSceneStore.getState().graph.getNode(frame.id)!;
    expect(hasComponent(after, 'children')).toBe(true);
    expect(after.components.children!.layout).toBeTruthy();
    expect(after.components.children!.layout!.mode).toBe('vertical');
    expect(useSelectionStore.getState().selectedIds.has(frame.id)).toBe(true);
    expect(useSceneStore.getState().graph.getRootIds()).toEqual([frame.id]);
  });

  it('single frame with layout → removes layout and child configs', async () => {
    const scene = useSceneStore.getState();
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    scene.addNode(frame);
    const rect = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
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
      },
    });
    scene.updateComponent(rect.id, 'layoutChild', {
      sizingAlongPrimary: 'fill',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
    });
    useSelectionStore.getState().select(frame.id);

    await toggleAutoLayoutFromSelection();

    const after = useSceneStore.getState().graph.getNode(frame.id)!;
    expect(after.components.children!.layout).toBeNull();
    const afterRect = useSceneStore.getState().graph.getNode(rect.id)!;
    expect(afterRect.components.layoutChild).toBeUndefined();
  });

  it('single primitive → wraps in new frame with default auto-layout', async () => {
    const scene = useSceneStore.getState();
    const rect = createNode('rect', { x: 10, y: 20, width: 100, height: 50 });
    scene.addNode(rect);
    useSelectionStore.getState().select(rect.id);

    await toggleAutoLayoutFromSelection();

    const rootIds = useSceneStore.getState().graph.getRootIds();
    expect(rootIds).toHaveLength(1);
    const wrapperId = rootIds[0]!;
    expect(wrapperId).not.toBe(rect.id);

    const wrapper = useSceneStore.getState().graph.getNode(wrapperId)!;
    expect(wrapper.type).toBe('frame');
    expect(wrapper.components.children!.layout).toBeTruthy();
    expect([...useSceneStore.getState().graph.getChildIds(wrapper.id)]).toEqual([rect.id]);
    expect(wrapper.components.transform).toMatchObject({ x: 10, y: 20, width: 100, height: 50 });

    expect(useSelectionStore.getState().selectedIds.has(wrapperId)).toBe(true);
  });

  it('multi-selection of horizontally-arranged rects → horizontal layout, gap inferred, children sorted by x', async () => {
    const scene = useSceneStore.getState();
    const r1 = createNode('rect', { x: 240, y: 0, width: 100, height: 100 });
    const r2 = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    const r3 = createNode('rect', { x: 120, y: 0, width: 100, height: 100 });
    scene.addNode(r1);
    scene.addNode(r2);
    scene.addNode(r3);
    useSelectionStore.getState().setSelection([r1.id, r2.id, r3.id]);

    await toggleAutoLayoutFromSelection();

    const rootIds = useSceneStore.getState().graph.getRootIds();
    expect(rootIds).toHaveLength(1);
    const wrapper = useSceneStore.getState().graph.getNode(rootIds[0]!)!;
    const layout = wrapper.components.children!.layout!;

    expect(layout.mode).toBe('horizontal');
    expect(layout.gap).toBe(20);
    expect(layout.crossAxisAlign).toBe('min');
    expect([...useSceneStore.getState().graph.getChildIds(wrapper.id)]).toEqual([r2.id, r3.id, r1.id]);
  });

  it('multi-selection of vertically-arranged rects → vertical layout', async () => {
    const scene = useSceneStore.getState();
    const a = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    const b = createNode('rect', { x: 0, y: 70, width: 50, height: 50 });
    scene.addNode(a);
    scene.addNode(b);
    useSelectionStore.getState().setSelection([a.id, b.id]);

    await toggleAutoLayoutFromSelection();

    const wrapper = useSceneStore
      .getState()
      .graph.getNode(useSceneStore.getState().graph.getRootIds()[0]!)!;
    const layout = wrapper.components.children!.layout!;
    expect(layout.mode).toBe('vertical');
    expect(layout.gap).toBe(20);
  });

  it('multi-selection of mixed types (rect + text + ellipse) → wraps all', async () => {
    const scene = useSceneStore.getState();
    const r = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    const t = createNode('text', { x: 70, y: 0, width: 50, height: 50 });
    const e = createNode('ellipse', { x: 140, y: 0, width: 50, height: 50 });
    scene.addNode(r);
    scene.addNode(t);
    scene.addNode(e);
    useSelectionStore.getState().setSelection([r.id, t.id, e.id]);

    await toggleAutoLayoutFromSelection();

    const rootIds = useSceneStore.getState().graph.getRootIds();
    expect(rootIds).toHaveLength(1);
    const wrapper = useSceneStore.getState().graph.getNode(rootIds[0]!)!;
    expect(useSceneStore.getState().graph.getChildIds(wrapper.id)).toHaveLength(3);
  });

  it('multi-selection with child of selected parent → only wraps top-level', async () => {
    const scene = useSceneStore.getState();
    const parent = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    scene.addNode(parent);
    const child = createNode('rect', { x: 0, y: 0, width: 50, height: 50 });
    scene.addNode(child, parent.id);
    const sibling = createNode('rect', { x: 250, y: 0, width: 50, height: 50 });
    scene.addNode(sibling);

    useSelectionStore.getState().setSelection([parent.id, child.id, sibling.id]);

    await toggleAutoLayoutFromSelection();

    const rootIds = useSceneStore.getState().graph.getRootIds();
    expect(rootIds).toHaveLength(1);
    const wrapper = useSceneStore.getState().graph.getNode(rootIds[0]!)!;
    const wrapperChildren = useSceneStore.getState().graph.getChildIds(wrapper.id);
    expect(wrapperChildren).toHaveLength(2);
    expect(wrapperChildren).toContain(parent.id);
    expect(wrapperChildren).toContain(sibling.id);
  });

  it('infers cross-axis center alignment when items are vertically centered in horizontal layout', async () => {
    const scene = useSceneStore.getState();
    const a = createNode('rect', { x: 0, y: 25, width: 50, height: 50 });
    const b = createNode('rect', { x: 70, y: 0, width: 50, height: 100 });
    scene.addNode(a);
    scene.addNode(b);
    useSelectionStore.getState().setSelection([a.id, b.id]);

    await toggleAutoLayoutFromSelection();

    const wrapper = useSceneStore
      .getState()
      .graph.getNode(useSceneStore.getState().graph.getRootIds()[0]!)!;
    expect(wrapper.components.children!.layout!.crossAxisAlign).toBe('center');
  });
});
