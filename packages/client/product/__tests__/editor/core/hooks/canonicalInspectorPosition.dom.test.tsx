import { act, screen, waitFor, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { useSceneTargetRevision } from '@/features/editor/core/hooks/useSceneTargetRevision';
import { expect, it, vi } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import {
  LocalScene,
  nodeSceneTarget,
  resolveSceneTargets,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import {
  renderEditorFixture,
  prepareEditorDrag,
  createEditorPresenceSession,
} from './_editorFixture';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useSelectedScene } from '@/features/editor/core/hooks/useSelectedScene';
import { useAuthoredPosition } from '@/features/editor/core/hooks/useAuthoredPosition';
import { useTransform } from '@/features/editor/ui/properties/hooks/useTransform';
import {
  useAutoLayout,
  useLayoutChild,
} from '@/features/editor/ui/properties/hooks/useAutoLayout';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useLiveSceneTargets } from '@/features/editor/core/hooks/useLiveSceneTargets';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { getNodePanelPosition } from '@/features/editor/ui/properties/utils/nodePanelPosition';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';

const readoutCounts = vi.hoisted(() => ({ compiled: 0, projected: 0 }));
vi.mock('@repo/renderer', async (original) => {
  const actual = await original<typeof import('@repo/renderer')>();
  return {
    ...actual,
    getPreparedTranslationReadout: (
      ...args: Parameters<typeof actual.getPreparedTranslationReadout>
    ) => {
      const compiled = actual.getPreparedTranslationReadout(...args);
      return compiled
        ? {
            read: (...read: Parameters<typeof compiled.read>) => {
              readoutCounts.compiled++;
              return compiled.read(...read);
            },
          }
        : null;
    },
    projectAuthoredEditNode: (
      ...args: Parameters<typeof actual.projectAuthoredEditNode>
    ) => {
      readoutCounts.projected++;
      return actual.projectAuthoredEditNode(...args);
    },
  };
});

let probe:
  | {
      targets: readonly ResolvedSceneTarget[];
      position: ReturnType<typeof useAuthoredPosition>;
      binding: ReturnType<typeof useTransform>;
      edit: ReturnType<typeof useEditSelection>;
      live: ReturnType<typeof useLiveSceneTargets>;
      layout: ReturnType<typeof useAutoLayout>;
      child: ReturnType<typeof useLayoutChild>;
    }
  | undefined;
function Probe() {
  const selection = useSelectedScene('except-position');
  const position = useAuthoredPosition(
    selection.graph,
    selection.targets,
    'canonical',
  );
  const binding = useTransform(selection.targets);
  const edit = useEditSelection(selection.targets);
  const live = useLiveSceneTargets(selection.targets);
  const layout = useAutoLayout(selection.targets);
  const child = useLayoutChild(selection.targets);
  // Test-only observation of the committed hook outputs, never read by React.
  // eslint-disable-next-line react-hooks/globals
  probe = {
    targets: selection.targets,
    position,
    binding,
    edit,
    live,
    layout,
    child,
  };
  return null;
}
async function fixture(
  nodes: readonly BaseNode[],
  options: { strict?: boolean; ids?: readonly string[] } = {},
) {
  const mounted = await renderEditorFixture(
    <>
      <PrimaryPropertiesPanel />
      <Probe />
    </>,
    { nodes, ...options },
  );
  return {
    ...mounted,
    async close() {
      await mounted.close();
      probe = undefined;
    },
  };
}
const rect = (x = 0, y = 0) =>
  createNode('rect', {
    transform: { x, y, width: 30, height: 20, rotation: 0 },
  });
it('immutable presentation coexists with current authored fields and fresh recipes', async () => {
  const node = rect();
  const f = await fixture([node]);
  try {
    const original = probe!,
      oldEdit = original.edit;
    act(() => f.graph.updateComponent(node.id, 'transform', { x: 10, y: 30 }));
    expect(probe!.targets).toBe(original.targets);
    expect(original.targets[0]!.node.components.transform.x).toBe(0);
    expect(probe!.position).toEqual({ x: 10, y: 30 });
    expect((screen.getByLabelText('Y') as HTMLInputElement).value).toBe('30');
    expect(probe!.live()[0]!.node.components.transform.x).toBe(10);
    act(() =>
      oldEdit('Fresh recipe', ({ target, node }) =>
        createSetPropertyIntent(
          target,
          {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          node.components.transform.y / 100,
        ),
      ),
    );
    await waitFor(() =>
      expect(f.graph.getNode(node.id)!.components.appearance.opacity).toBe(0.3),
    );
  } finally {
    await f.close();
  }
});
it('current line endpoints and rotation are read by retained transform actions', async () => {
  const line = createNode('line', {
    transform: { x: 0, y: 0, width: 40, height: 10, rotation: 0 },
  });
  const f = await fixture([line]);
  try {
    const binding = probe!.binding;
    act(() =>
      f.graph.updateComponent(line.id, 'transform', {
        x: 45,
        y: 15,
        width: 80,
        height: 40,
        rotation: 180,
      }),
    );
    act(() => binding.setX(100));
    await waitFor(() =>
      expect(getNodePanelPosition(f.graph.getNode(line.id)!).x).toBeCloseTo(
        100,
      ),
    );
    act(() => binding.rotate90());
    await waitFor(() =>
      expect(f.graph.getNode(line.id)!.components.transform.rotation).toBe(-90),
    );
    const current = probe!.binding;
    act(() => current.toggleFlipHorizontal());
    await waitFor(() =>
      expect(
        f.graph.getNode(line.id)!.components.transform.flipHorizontal,
      ).toBe(true),
    );
  } finally {
    await f.close();
  }
});
it('open Mixed XY details reflect canonical coordinates independently of presentation', async () => {
  const a = { ...rect(0, 0), name: 'Alpha' },
    b = { ...rect(20, 0), name: 'Beta' };
  const f = await fixture([a, b]);
  try {
    await f.user.click(screen.getByLabelText('X'));
    expect((await screen.findByText('Beta')).closest('li')?.textContent).toBe(
      'Beta20',
    );
    const targets = probe!.targets;
    act(() =>
      f.graph.batchUpdate(() => {
        f.graph.updateComponent(a.id, 'transform', { x: 10 });
        f.graph.updateComponent(b.id, 'transform', { x: 30 });
      }),
    );
    expect(probe!.targets).toBe(targets);
    expect(screen.getByText('Beta').closest('li')?.textContent).toBe('Beta30');
  } finally {
    await f.close();
  }
});
it('full then XY batches retain nonposition invalidation without an intervening render', async () => {
  const a = rect();
  const f = await fixture([a]);
  try {
    const before = probe!.targets;
    act(() => {
      f.graph.updateComponent(a.id, 'appearance', { opacity: 0.2 });
      f.graph.updateComponent(a.id, 'transform', { x: 10 });
    });
    expect(probe!.targets).not.toBe(before);
    expect(probe!.targets[0]!.node.components.appearance.opacity).toBe(0.2);
    expect(probe!.position.x).toBe(10);
    const second = probe!.targets;
    act(() =>
      f.graph.batchUpdate(() => {
        f.graph.updateNode(a.id, { name: 'Rename' });
        f.graph.updateComponent(a.id, 'transform', { x: 20 });
      }),
    );
    expect(probe!.targets).not.toBe(second);
    expect(probe!.targets[0]!.node.name).toBe('Rename');
    act(() => f.graph.removeNode(a.id));
    expect(probe!.targets).toHaveLength(0);
    expect(probe!.position.x).toBeUndefined();
  } finally {
    await f.close();
  }
});
it('parent-child and group style membership survive XY and refresh on reparent', async () => {
  const group = createNode('group', {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
  });
  const child = { ...rect(20, 30), parentId: group.id };
  const frame = createNode('frame', {
    transform: { x: 500, y: 0, width: 100, height: 100, rotation: 0 },
  });
  const f = await fixture([group, child, frame], { ids: [group.id, child.id] });
  try {
    const targets = probe!.targets;
    act(() =>
      f.graph.batchUpdate(() => {
        f.graph.updateComponent(group.id, 'transform', { x: 100 });
        f.graph.updateComponent(child.id, 'transform', { x: 40 });
      }),
    );
    expect(probe!.targets).toBe(targets);
    expect(probe!.live().map((t) => t.node.components.transform.x)).toEqual([
      100,
    ]);
    expect(f.graph.getNode(child.id)!.components.transform.x).toBe(40);
    act(() => f.graph.moveNode(child.id, frame.id));
    expect(probe!.targets).not.toBe(targets);
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget(child.id)]),
    );
    expect(probe!.targets[0]!.node.parentId).toBe(frame.id);
  } finally {
    await f.close();
  }
});
it('ghost-only targets and ghost promotion stay fully current', async () => {
  const root = rect(),
    ghost = { ...rect(25, 35), name: 'Ghost' };
  const f = await fixture([root], { ids: [] });
  const owner = f.local.forOwner(Symbol('ghost'));
  try {
    act(() => {
      owner.addGhost(ghost, null);
      useSelectionStore.getState().setSelection([nodeSceneTarget(ghost.id)]);
    });
    expect(probe!.targets[0]!.node.id).toBe(ghost.id);
    expect(probe!.position).toEqual({ x: 25, y: 35 });
    act(() => owner.overrideNode(ghost.id, { transform: { x: 45 } }));
    expect(probe!.position.x).toBe(45);
    act(() => {
      f.graph.addNode({
        ...ghost,
        components: {
          ...ghost.components,
          transform: { ...ghost.components.transform, x: 45 },
        },
      });
      owner.clear();
    });
    expect(probe!.targets[0]!.node.components.transform.x).toBe(45);
    expect(probe!.live()[0]!.node.components.transform.x).toBe(45);
  } finally {
    owner.clear();
    await f.close();
  }
});
it('instance/source component publication retains full resolution and inherited collections', async () => {
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
  });
  const f = await fixture([frame]);
  try {
    let component!: Awaited<ReturnType<typeof createComponent>>,
      instance!: Awaited<ReturnType<typeof createInstance>>;
    await act(async () => {
      component = await createComponent({ nodeIds: [frame.id] });
      instance = await createInstance({
        componentSetId: component.data!.setId,
        position: { x: 300, y: 400 },
      });
    });
    expect(instance.ok).toBe(true);
    const id = instance.data!.instanceId;
    act(() => useSelectionStore.getState().setSelection([nodeSceneTarget(id)]));
    const old = probe!.targets;
    act(() => f.graph.updateComponent(id, 'transform', { x: 310 }));
    expect(probe!.targets).not.toBe(old);
    expect(probe!.position.x).toBe(310);
    const source = component.data!.variantIds[0]!;
    const before = probe!.targets;
    act(() => f.graph.updateComponent(source, 'appearance', { opacity: 0.4 }));
    expect(probe!.targets).not.toBe(before);
    expect(probe!.live()[0]!.node.components.instance).toBeDefined();
  } finally {
    await f.close();
  }
});
it('undo redo and back-to-back committed/cancelled gestures keep live positions', async () => {
  const node = rect();
  const f = await fixture([node]);
  let session = createEditorPresenceSession();
  try {
    const snapshot = probe!.targets;
    act(() => {
      session.begin();
      session.preview([
        {
          kind: 'set-property',
          target: nodeSceneTarget(node.id),
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['x'],
          },
          value: 25,
        },
      ]);
    });
    expect(probe!.position.x).toBe(25);
    expect(probe!.live()[0]!.node.components.transform.x).toBe(25);
    await act(async () => {
      await session.commit('Move');
    });
    expect(probe!.position.x).toBe(25);
    expect(probe!.targets).toBe(snapshot);
    await act(async () => {
      await f.doc.undo.undo();
    });
    expect(probe!.position.x).toBe(0);
    await act(async () => {
      await f.doc.undo.redo();
    });
    expect(probe!.position.x).toBe(25);
    session = createEditorPresenceSession();
    act(() => {
      session.begin();
      session.preview([
        {
          kind: 'set-property',
          target: nodeSceneTarget(node.id),
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['x'],
          },
          value: 50,
        },
      ]);
    });
    expect(probe!.position.x).toBe(50);
    act(() => session.cancel());
    expect(probe!.position.x).toBe(25);
  } finally {
    session.cancel();
    await f.close();
  }
});
it('source replacement ABA and unmount retire captured actions, StrictMode keeps current actions', async () => {
  const node = rect();
  const f = await fixture([node], { strict: true });
  try {
    const old = probe!.binding;
    act(() => {
      setCurrentLocalScene(new LocalScene(f.graph));
      setCurrentLocalScene(f.local);
    });
    act(() => old.setX(111));
    await new Promise((r) => setTimeout(r, 0));
    expect(f.graph.getNode(node.id)!.components.transform.x).toBe(0);
    act(() => probe!.binding.setX(50));
    await waitFor(() =>
      expect(f.graph.getNode(node.id)!.components.transform.x).toBe(50),
    );
    const beforeUnmount = probe!.binding;
    f.unmount();
    act(() => beforeUnmount.setX(999));
    await new Promise((r) => setTimeout(r, 0));
    expect(f.graph.getNode(node.id)!.components.transform.x).toBe(50);
  } finally {
    await f.close();
  }
});

it('foreign source publication refreshes selected occurrence before actions', async () => {
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
  });
  const f = await fixture([frame]);
  try {
    let component!: Awaited<ReturnType<typeof createComponent>>;
    await act(async () => {
      component = await createComponent({ nodeIds: [frame.id] });
    });
    let instance!: Awaited<ReturnType<typeof createInstance>>;
    await act(async () => {
      instance = await createInstance({
        componentSetId: component.data!.setId,
        position: { x: 300, y: 400 },
      });
    });
    expect(instance.ok).toBe(true);
    const placed = f.graph.getNode(instance.data!.instanceId)!;
    let destinationId!: string;
    act(() => {
      destinationId = f.doc.addPage('Destination');
    });
    const destination = f.doc.getPage(destinationId)!;
    act(() => {
      f.graph.removeNode(placed.id);
      destination.sceneGraph.addNode(placed);
      attachSceneGraph(destination.sceneGraph);
      setCurrentLocalScene(new LocalScene(destination.sceneGraph));
      useActivePageStore.setState({ activePageId: destination.id });
      useSelectionStore.getState().setSelection([]);
    });
    act(() =>
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget(instance.data!.instanceId)]),
    );
    const old = probe!.targets,
      version = destination.sceneGraph.getVersion();
    act(() =>
      f.graph.updateComponent(component.data!.variantIds[0]!, 'appearance', {
        opacity: 0.4,
      }),
    );
    expect(destination.sceneGraph.getVersion()).toBe(version);
    expect(probe!.targets).not.toBe(old);
    expect(probe!.targets).toEqual(
      resolveSceneTargets({
        pageId: destination.id,
        graph: destination.sceneGraph,
        components: f.doc.componentIndex,
        targets: [nodeSceneTarget(placed.id)],
      }),
    );
    expect(probe!.live()[0]!.node.components.instance).toBeDefined();
  } finally {
    await f.close();
  }
});

it('retained layout recipes read current bounds and preserve current flex fields', async () => {
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
    children: {
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: 'horizontal' },
    },
  });
  const child = {
    ...rect(),
    parentId: frame.id,
    components: {
      ...rect().components,
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        bounds: { horizontal: { max: 100 }, vertical: {} },
      },
    },
  };
  const f = await fixture([frame, child], { ids: [child.id] });
  try {
    const oldChild = probe!.child;
    act(() =>
      f.graph.updateComponent(child.id, 'layoutChild', {
        bounds: { horizontal: { max: 20 }, vertical: {} },
      }),
    );
    act(() => oldChild.setMinWidth(30));
    await waitFor(() =>
      expect(
        f.graph.getNode(child.id)!.components.layoutChild!.bounds.horizontal,
      ).toEqual({ min: 30, max: 30 }),
    );
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget(frame.id)]),
    );
    const oldLayout = probe!.layout;
    act(() =>
      f.graph.updateComponent(frame.id, 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          padding: { top: 8, right: 7, bottom: 6, left: 5 },
        },
      }),
    );
    act(() => oldLayout.setGap(17));
    await waitFor(() =>
      expect(
        f.graph.getNode(frame.id)!.components.children!.flexLayout!.distribution
          .gap,
      ).toBe(17),
    );
    expect(
      f.graph.getNode(frame.id)!.components.children!.flexLayout!.direction,
    ).toBe('vertical');
    expect(
      f.graph.getNode(frame.id)!.components.children!.flexLayout!.padding,
    ).toEqual({ top: 8, right: 7, bottom: 6, left: 5 });
  } finally {
    await f.close();
  }
});

it('canonical scalar checks LocalScene ownership and projection completeness before cached compiled answer', async () => {
  const node = rect();
  const f = await fixture([node]);
  const { prepared, session } = prepareEditorDrag(f, [node.id]);
  let foreignId!: string;
  try {
    const frame = prepared.project({ x: 25, y: 35 }).presence;
    act(() => {
      session.begin();
      session.previewPresenceFrame(frame);
    });
    expect(probe!.position.x).toBe(25);
    expect(readoutCounts.compiled).toBeGreaterThan(0);
    readoutCounts.compiled = 0;
    act(() => setCurrentLocalScene(new LocalScene(f.graph)));
    expect(probe!.position.x).toBe(25);
    expect(readoutCounts.compiled).toBeGreaterThan(0);
    act(() => {
      foreignId = f.doc.addPage('Foreign');
    });
    const other = f.doc.getPage(foreignId)!;
    readoutCounts.compiled = 0;
    act(() => setCurrentLocalScene(new LocalScene(other.sceneGraph)));
    expect(probe!.position.x).toBe(0);
    expect(readoutCounts.compiled).toBe(0);
    act(() => setCurrentLocalScene(f.local));
    expect(probe!.position.x).toBe(25);
    readoutCounts.compiled = 0;
    readoutCounts.projected = 0;
    const complete = vi
      .spyOn(f.graph, 'hasCompleteShadowProjection')
      .mockReturnValue(false);
    act(() => session.previewPresenceFrame(frame));
    expect(readoutCounts.compiled).toBe(0);
    expect(readoutCounts.projected).toBeGreaterThan(0);
    expect(probe!.position.x).toBe(25);
    complete.mockRestore();
    act(() => session.previewPresenceFrame(frame));
    expect(probe!.position.x).toBe(25);
    readoutCounts.compiled = 0;
    act(() => f.local.rebind(other.sceneGraph));
    expect(probe!.position.x).toBe(0);
    expect(readoutCounts.compiled).toBe(0);
    act(() => f.local.rebind(f.graph));
    expect(probe!.position.x).toBe(25);
  } finally {
    session.cancel();
    prepared.dispose();
    vi.restoreAllMocks();
    await f.close();
  }
});

it('selection address replacement retires retained actions without retiring same-address XY actions', async () => {
  const a = rect(),
    b = rect(50, 60);
  const f = await fixture([a, b], { ids: [a.id] });
  try {
    const old = probe!.edit;
    act(() => f.graph.updateComponent(a.id, 'transform', { x: 5 }));
    act(() =>
      old('Same address', ({ target, node }) =>
        createSetPropertyIntent(
          target,
          {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          node.components.transform.x / 10,
        ),
      ),
    );
    await waitFor(() =>
      expect(f.graph.getNode(a.id)!.components.appearance.opacity).toBe(0.5),
    );
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget(b.id)]),
    );
    act(() =>
      old('Retired address', ({ target }) =>
        createSetPropertyIntent(
          target,
          {
            kind: 'component-field',
            component: 'appearance',
            path: ['opacity'],
          },
          0.1,
        ),
      ),
    );
    expect(f.graph.getNode(a.id)!.components.appearance.opacity).toBe(0.5);
    expect(f.graph.getNode(b.id)!.components.appearance.opacity).toBe(1);
  } finally {
    await f.close();
  }
});

it('releases component-index revision subscriptions when graph unsubscribe fails and remains reactive after StrictMode remount', async () => {
  const frame = createNode('frame');
  const mounted = await renderEditorFixture(<div />, { nodes: [frame] });
  let component!: Awaited<ReturnType<typeof createComponent>>;
  await act(async () => {
    component = await createComponent({ nodeIds: [frame.id] });
  });
  expect(component.ok).toBe(true);
  const targets = [nodeSceneTarget(component.data!.setId)];
  const subscribeIndex =
    mounted.doc.componentRegistry.subscribeComponentIndex.bind(
      mounted.doc.componentRegistry,
    );
  const indexStop = vi.fn();
  const indexSubscription = vi
    .spyOn(mounted.doc.componentRegistry, 'subscribeComponentIndex')
    .mockImplementation((notify) => {
      const stop = subscribeIndex(notify);
      return () => {
        indexStop();
        stop();
      };
    });
  const subscribeGraph = mounted.graph.subscribeAll.bind(mounted.graph);
  const graphStop = vi.fn();
  const graphSubscription = vi
    .spyOn(mounted.graph, 'subscribeAll')
    .mockImplementation((notify) => {
      const stop = subscribeGraph(notify);
      return () => {
        graphStop();
        stop();
        throw new Error('revision graph unsubscribe failed');
      };
    });
  const hook = renderHook(() =>
    useSceneTargetRevision(
      mounted.doc,
      mounted.graph,
      targets,
      'revision-component',
      'except-position',
    ),
  );
  try {
    expect(graphSubscription).toHaveBeenCalledOnce();
    // A set's own records reach it through the graph; the index is joined
    // only by readers of instances, and whatever was joined is released.
    expect(indexSubscription.mock.calls.length).toBeLessThanOrEqual(1);
    expect(() => hook.unmount()).toThrow();
    expect(graphStop).toHaveBeenCalledOnce();
    expect(indexStop).toHaveBeenCalledTimes(
      indexSubscription.mock.calls.length,
    );
    graphSubscription.mockRestore();
    indexSubscription.mockRestore();
    const again = renderHook(
      () =>
        useSceneTargetRevision(
          mounted.doc,
          mounted.graph,
          targets,
          'revision-component',
          'except-position',
        ),
      { wrapper: StrictMode },
    );
    const before = again.result.current;
    act(() =>
      mounted.graph.updateNode(component.data!.setId, {
        name: 'Current component',
      }),
    );
    expect(again.result.current).not.toBe(before);
    again.unmount();
  } finally {
    graphSubscription.mockRestore();
    indexSubscription.mockRestore();
    hook.unmount();
    await mounted.close();
  }
});
