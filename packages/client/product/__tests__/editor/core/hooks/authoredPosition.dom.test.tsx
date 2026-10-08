import { act, cleanup, renderHook, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  getWorldTransform,
  nodeWorldAffine,
  getNodeAuthoredPosition,
} from '@repo/engine/geometry';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { PreparedDragTranslation } from '../../../../../../renderer/src/interactions/gestures/NodeDragInteraction/PreparedDragTranslation';
import { NodeLiveEditSession } from '../../../../../../renderer/src/interactions/NodeLiveEditSession';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useSelectedScene } from '@/features/editor/core/hooks/useSelectedScene';
import { useAuthoredPosition } from '@/features/editor/core/hooks/useAuthoredPosition';
import {
  presenceProvider,
  clearLocalPresence,
} from '@/features/editor/core/engine/presenceProvider';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { renderWithDoc } from '@test/_test-utils';

const counts = vi.hoisted(() => ({ projected: 0 }));
vi.mock('@repo/renderer', async (original) => {
  const actual = await original<typeof import('@repo/renderer')>();
  return {
    ...actual,
    projectAuthoredEditNode: (
      ...args: Parameters<typeof actual.projectAuthoredEditNode>
    ) => {
      counts.projected++;
      return actual.projectAuthoredEditNode(...args);
    },
  };
});
const value = (name: string) =>
  (screen.getByLabelText(name) as HTMLInputElement).value;
afterEach(() => {
  cleanup();
  clearLocalPresence();
  useSelectionStore.getState().setSelection([]);
  useActivePageStore.setState({ activePageId: null });
  setCurrentLocalScene(null);
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

it.each([1, 2, 400])(
  'keeps live XY isolated for %i selected nodes; resize, source updates and cancel remain reactive in StrictMode',
  async (count) => {
    let detach = () => {};
    let local!: LocalScene;
    const mounted = await renderWithDoc(
      <StrictMode>
        <PrimaryPropertiesPanel />
      </StrictMode>,
      {
        setup: (doc) => {
          const page = doc.getPages()[0]!;
          page.sceneGraph.batchUpdate(() => {
            for (let i = 0; i < count; i++)
              page.sceneGraph.addNode({
                ...createNode('rect', {
                  transform: { x: 10, y: 20, width: 100, height: 80 },
                }),
                id: `r${i}`,
              });
          });
          detach = attachSceneGraph(page.sceneGraph);
          local = new LocalScene(page.sceneGraph);
          setCurrentLocalScene(local);
          useActivePageStore.setState({ activePageId: page.id });
          useSelectionStore
            .getState()
            .setSelection(
              Array.from({ length: count }, (_, i) => nodeSceneTarget(`r${i}`)),
            );
        },
      },
    );
    const graph = mounted.doc.getPages()[0]!.sceneGraph,
      nodes = Array.from({ length: count }, (_, i) => graph.getNode(`r${i}`)!);
    const start = getWorldTransform(graph, 'r0'),
      prepared = PreparedDragTranslation.prepare({
        graph,
        sourceGraph: graph,
        sourceVersion: graph.getVersion(),
        primaryId: 'r0',
        primaryStart: start,
        otherStarts: new Map(
          nodes.slice(1).map((n) => [n.id, getWorldTransform(graph, n.id)]),
        ),
        carriedIds: new Set(nodes.map((n) => n.id)),
        autoLayoutAffine: (id) => nodeWorldAffine(graph, id),
      })!;
    const session = new NodeLiveEditSession({
      presence: presenceProvider,
      state: createStateProvider(),
      localScene: local.forOwner(Symbol('test')),
      overlay: 'presence',
      kind: 'drag',
    });
    try {
      act(() => session.begin());
      act(() =>
        session.previewPresenceFrame(
          prepared.project({ x: start.x + 5, y: start.y + 7 }).presence,
        ),
      );
      expect(value('X')).toBe('15');
      expect(value('Y')).toBe('27');
      expect(value('W')).toBe('100');
      counts.projected = 0;
      act(() =>
        session.previewPresenceFrame(
          prepared.project({ x: start.x + 10, y: start.y + 15 }).presence,
        ),
      );
      expect(value('X')).toBe('20');
      expect(value('Y')).toBe('35');
      expect(counts.projected).toBe(0);
      // An uncompiled drag still refreshes its authored local position.
      act(() =>
        session.previewPresenceFrame({
          nodeIds: nodes.map((n) => n.id),
          transformSpace: 'world',
          overrides: new Map(
            nodes.map((n) => [
              n.id,
              { transform: { ...n.components.transform, x: 30, y: 40 } },
            ]),
          ),
        }),
      );
      expect(value('X')).toBe('30');
      act(() => session.cancel());
      const resize = new NodeLiveEditSession({
        presence: presenceProvider,
        state: createStateProvider(),
        localScene: local.forOwner(Symbol('resize')),
        overlay: 'presence',
        kind: 'resize',
      });
      try {
        act(() => {
          resize.begin();
          resize.previewPresenceFrame({
            nodeIds: nodes.map((n) => n.id),
            transformSpace: 'world',
            overrides: new Map(
              nodes.map((n) => [
                n.id,
                {
                  transform: {
                    ...n.components.transform,
                    x: 30,
                    y: 40,
                    width: 140,
                    height: 120,
                  },
                },
              ]),
            ),
          });
        });
        expect(value('W')).toBe('140');
        expect(value('H')).toBe('120');
        expect(value('X')).toBe('30');
      } finally {
        act(() => resize.cancel());
      }
      expect(value('X')).toBe('10');
      expect(value('W')).toBe('100');
      await act(async () => {
        graph.updateComponent('r0', 'transform', { x: 75 });
        await Promise.resolve();
      });
      if (count === 1) expect(value('X')).toBe('75');
      else
        expect(
          (screen.getByLabelText('X') as HTMLInputElement).placeholder,
        ).toBe('Mixed');
    } finally {
      session.cancel();
      prepared.dispose();
      mounted.unmount();
      detach();
      setCurrentDoc(null);
      await mounted.doc.destroy();
    }
  },
);

it('uses the effective graph for duplicate ghosts under an offset and rotated parent', async () => {
  let local!: LocalScene,
    detach = () => {};
  const mounted = await renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      page.sceneGraph.addNode({
        ...createNode('frame', { transform: { x: 100, y: -30, rotation: 27 } }),
        id: 'parent',
      });
      detach = attachSceneGraph(page.sceneGraph);
      local = new LocalScene(page.sceneGraph);
      setCurrentLocalScene(local);
      local.forOwner(Symbol('ghost')).addGhost(
        {
          ...createNode('rect', {
            transform: { x: 17, y: 23, width: 50, height: 30 },
          }),
          id: 'ghost',
        },
        'parent',
      );
      useActivePageStore.setState({ activePageId: page.id });
      useSelectionStore.getState().setSelection([nodeSceneTarget('ghost')]);
    },
  });
  const hook = renderHook(() => useSelectedScene(), {
    wrapper: ({ children }) => (
      <WorkspaceDocProvider value={mounted.doc}>
        {children}
      </WorkspaceDocProvider>
    ),
  });
  const session = new NodeLiveEditSession({
    presence: presenceProvider,
    state: createStateProvider(),
    localScene: local.forOwner(Symbol('test')),
    overlay: 'presence',
    kind: 'drag',
  });
  try {
    const graph = hook.result.current.graph!,
      node = hook.result.current.targets[0]!.node,
      start = getWorldTransform(graph, node.id);
    const overrides = new Map([
      [
        'ghost',
        {
          transform: {
            ...node.components.transform,
            x: start.x + 15,
            y: start.y - 9,
          },
        },
      ],
    ]);
    act(() => {
      session.begin();
      session.previewPresenceFrame({
        nodeIds: ['ghost'],
        overrides,
        transformSpace: 'world',
      });
    });
    const snapshot = hook.result.current.targets[0]!.node;
    const expected = getNodeAuthoredPosition(snapshot);
    expect(value('X')).toBe(String(Math.round(expected.x)));
    expect(value('Y')).toBe(String(Math.round(expected.y)));
    expect(expected.x).not.toBe(overrides.get('ghost')!.transform.x);
  } finally {
    session.cancel();
    hook.unmount();
    mounted.unmount();
    detach();
    setCurrentDoc(null);
    await mounted.doc.destroy();
  }
});

it('does not retain an old selection or frame when the scalar reader is unmounted/remounted', async () => {
  let local!: LocalScene,
    detach = () => {};
  const mounted = await renderWithDoc(<div />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      page.sceneGraph.addNode({ ...createNode('rect'), id: 'r' });
      detach = attachSceneGraph(page.sceneGraph);
      local = new LocalScene(page.sceneGraph);
      setCurrentLocalScene(local);
      useActivePageStore.setState({ activePageId: page.id });
      useSelectionStore.getState().setSelection([nodeSceneTarget('r')]);
    },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <StrictMode>
      <WorkspaceDocProvider value={mounted.doc}>
        {children}
      </WorkspaceDocProvider>
    </StrictMode>
  );
  const usePosition = () => {
    const selected = useSelectedScene('except-position');
    return useAuthoredPosition(selected.graph, selected.targets);
  };
  const hook = renderHook(usePosition, { wrapper });
  const session = new NodeLiveEditSession({
    presence: presenceProvider,
    state: createStateProvider(),
    localScene: local.forOwner(Symbol('test')),
    overlay: 'presence',
    kind: 'local-transform',
  });
  try {
    act(() => {
      session.begin();
      session.preview({
        kind: 'node',
        id: 'r',
        patch: {
          transform: { x: 25, y: 35, width: 100, height: 100, rotation: 0 },
        },
        transformSpace: 'local',
      });
    });
    expect(hook.result.current).toEqual({ x: 25, y: 35 });
    hook.unmount();
    act(() => session.cancel());
    const again = renderHook(usePosition, { wrapper });
    expect(again.result.current).toEqual({ x: 0, y: 0 });
    again.unmount();
  } finally {
    session.cancel();
    mounted.unmount();
    detach();
    setCurrentDoc(null);
    await mounted.doc.destroy();
  }
});

it('keeps an open Mixed list current when a prepared drag leaves the common value Mixed', async () => {
  let local!: LocalScene,
    detach = () => {};
  const mounted = await renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      for (let i = 0; i < 2; i++)
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 10 + i * 10, y: 20 + i * 20 },
          }),
          id: `r${i}`,
          name: `Mixed node ${i}`,
        });
      detach = attachSceneGraph(page.sceneGraph);
      local = new LocalScene(page.sceneGraph);
      setCurrentLocalScene(local);
      useActivePageStore.setState({ activePageId: page.id });
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget('r0'), nodeSceneTarget('r1')]);
    },
  });
  const graph = mounted.doc.getPages()[0]!.sceneGraph,
    start = getWorldTransform(graph, 'r0');
  const prepared = PreparedDragTranslation.prepare({
    graph,
    sourceGraph: graph,
    sourceVersion: graph.getVersion(),
    primaryId: 'r0',
    primaryStart: start,
    otherStarts: new Map([['r1', getWorldTransform(graph, 'r1')]]),
    carriedIds: new Set(['r0', 'r1']),
    autoLayoutAffine: (id) => nodeWorldAffine(graph, id),
  })!;
  const session = new NodeLiveEditSession({
    presence: presenceProvider,
    state: createStateProvider(),
    localScene: local.forOwner(Symbol('test')),
    overlay: 'presence',
    kind: 'drag',
  });
  try {
    await mounted.user.click(screen.getByLabelText('X'));
    expect(screen.getByText('Mixed node 1').closest('li')?.textContent).toBe(
      'Mixed node 120',
    );
    act(() => {
      session.begin();
      session.previewPresenceFrame(
        prepared.project({ x: start.x + 5, y: start.y + 7 }).presence,
      );
    });
    expect(screen.getByText('Mixed node 1').closest('li')?.textContent).toBe(
      'Mixed node 125',
    );
    act(() =>
      session.previewPresenceFrame(
        prepared.project({ x: start.x + 10, y: start.y + 15 }).presence,
      ),
    );
    expect(screen.getByText('Mixed node 1').closest('li')?.textContent).toBe(
      'Mixed node 130',
    );
  } finally {
    act(() => session.cancel());
    prepared.dispose();
    mounted.unmount();
    detach();
    setCurrentDoc(null);
    await mounted.doc.destroy();
  }
});
