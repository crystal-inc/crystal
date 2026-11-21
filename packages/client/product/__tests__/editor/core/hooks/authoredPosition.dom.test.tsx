import { act, cleanup, renderHook, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import { resolveTestSceneTarget } from '@test/_sceneTargetTestUtils';
import {
  getWorldTransform,
  getNodeAuthoredPosition,
  WorldTransformCache,
} from '@repo/engine/geometry';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useSelectedScene } from '@/features/editor/core/hooks/useSelectedScene';
import { useAuthoredPosition } from '@/features/editor/core/hooks/useAuthoredPosition';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  renderEditorFixture,
  prepareEditorDrag,
  createNodePresenceSession,
} from './_editorFixture';

const counts = vi.hoisted(() => ({ projected: 0, projectionStops: 0 }));
vi.mock('@repo/renderer', async (original) => {
  const actual = await original<typeof import('@repo/renderer')>();
  return {
    ...actual,
    subscribeActiveAuthoredEditProjection: (
      ...args: Parameters<typeof actual.subscribeActiveAuthoredEditProjection>
    ) => {
      const stop = actual.subscribeActiveAuthoredEditProjection(...args);
      return () => {
        counts.projectionStops++;
        stop();
      };
    },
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
afterEach(cleanup);

it.each([1, 2, 400])(
  'keeps live XY isolated for %i selected nodes; resize, source updates and cancel remain reactive in StrictMode',
  async (count) => {
    const mounted = await renderEditorFixture(<PrimaryPropertiesPanel />, {
      strict: true,
      nodes: Array.from({ length: count }, (_, i) => ({
        ...createNode('rect', {
          transform: { x: 10, y: 20, width: 100, height: 80 },
        }),
        id: `r${i}`,
      })),
    });
    const { graph, local } = mounted;
    const nodes = Array.from(
      { length: count },
      (_, i) => graph.getNode(`r${i}`)!,
    );
    const { start, prepared, session } = prepareEditorDrag(
      mounted,
      nodes.map((n) => n.id),
    );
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
      const resize = createNodePresenceSession(local, 'resize');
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
      await mounted.close();
    }
  },
);

it('uses the effective graph for duplicate ghosts under an offset and rotated parent', async () => {
  const mounted = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    nodes: [
      {
        ...createNode('frame', { transform: { x: 100, y: -30, rotation: 27 } }),
        id: 'parent',
      },
    ],
    ids: ['ghost'],
    setup: (_graph, local) =>
      local.forOwner(Symbol('ghost')).addGhost(
        {
          ...createNode('rect', {
            transform: { x: 17, y: 23, width: 50, height: 30 },
          }),
          id: 'ghost',
        },
        'parent',
      ),
  });
  const hook = renderHook(() => useSelectedScene(), {
    wrapper: ({ children }) => (
      <WorkspaceDocProvider value={mounted.doc}>
        {children}
      </WorkspaceDocProvider>
    ),
  });
  const session = createNodePresenceSession(mounted.local);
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
    await mounted.close();
  }
});

it('does not retain an old selection or frame when the scalar reader is unmounted/remounted', async () => {
  const mounted = await renderEditorFixture(<div />, {
    nodes: [{ ...createNode('rect'), id: 'r' }],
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
  const session = createNodePresenceSession(mounted.local, 'local-transform');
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
    await mounted.close();
  }
});

it('keeps an open Mixed list current when a prepared drag leaves the common value Mixed', async () => {
  const mounted = await renderEditorFixture(<PrimaryPropertiesPanel />, {
    nodes: Array.from({ length: 2 }, (_, i) => ({
      ...createNode('rect', { transform: { x: 10 + i * 10, y: 20 + i * 20 } }),
      id: `r${i}`,
      name: `Mixed node ${i}`,
    })),
  });
  const { start, prepared, session } = prepareEditorDrag(mounted, ['r0', 'r1']);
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
    await mounted.close();
  }
});

it('releases live position resources even when canonical unsubscribe fails, then remounts with current positions', async () => {
  const mounted = await renderEditorFixture(<div />, {
    nodes: [
      {
        ...createNode('rect', { transform: { x: 10, y: 20 } }),
        id: 'cleanup-position',
      },
    ],
  });
  const targets = [
    resolveTestSceneTarget(mounted.doc, nodeSceneTarget('cleanup-position')),
  ];
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <WorkspaceDocProvider value={mounted.doc}>{children}</WorkspaceDocProvider>
  );
  const subscribeGraph = mounted.graph.subscribeAll.bind(mounted.graph);
  const graphStop = vi.fn();
  const graphSubscription = vi
    .spyOn(mounted.graph, 'subscribeAll')
    .mockImplementation((notify) => {
      const stop = subscribeGraph(notify);
      return () => {
        graphStop();
        stop();
        throw new Error('canonical unsubscribe failed');
      };
    });
  const subscribeLocal = mounted.local.subscribe.bind(mounted.local);
  const localStop = vi.fn();
  const localSubscription = vi
    .spyOn(mounted.local, 'subscribe')
    .mockImplementation((notify) => {
      const stop = subscribeLocal(notify);
      return () => {
        localStop();
        stop();
      };
    });
  const dispose = vi.spyOn(WorldTransformCache.prototype, 'dispose');
  counts.projectionStops = 0;
  const hook = renderHook(
    () => useAuthoredPosition(mounted.graph, targets, 'canonical'),
    { wrapper },
  );
  try {
    expect(hook.result.current).toEqual({ x: 10, y: 20 });
    expect(() => hook.unmount()).toThrow();
    expect(graphStop).toHaveBeenCalledOnce();
    expect(localStop).toHaveBeenCalledOnce();
    expect(counts.projectionStops).toBe(1);
    expect(dispose).toHaveBeenCalledOnce();
    graphSubscription.mockRestore();
    localSubscription.mockRestore();
    act(() =>
      mounted.graph.updateComponent('cleanup-position', 'transform', {
        x: 75,
        y: 85,
      }),
    );
    const again = renderHook(
      () => useAuthoredPosition(mounted.graph, targets, 'canonical'),
      { wrapper },
    );
    expect(again.result.current).toEqual({ x: 75, y: 85 });
    again.unmount();
  } finally {
    graphSubscription.mockRestore();
    localSubscription.mockRestore();
    dispose.mockRestore();
    hook.unmount();
    await mounted.close();
  }
});

it('rolls back live position subscriptions when a later canonical subscription fails', async () => {
  const mounted = await renderEditorFixture(<div />, {
    nodes: [{ ...createNode('rect'), id: 'partial-position' }],
  });
  const targets = [
    resolveTestSceneTarget(mounted.doc, nodeSceneTarget('partial-position')),
  ];
  const dispose = vi.spyOn(WorldTransformCache.prototype, 'dispose');
  const graphSubscription = vi
    .spyOn(mounted.graph, 'subscribeAll')
    .mockImplementation(() => {
      throw new Error('canonical subscribe failed');
    });
  counts.projectionStops = 0;
  try {
    expect(() =>
      renderHook(
        () => useAuthoredPosition(mounted.graph, targets, 'canonical'),
        {
          wrapper: ({ children }) => (
            <WorkspaceDocProvider value={mounted.doc}>
              {children}
            </WorkspaceDocProvider>
          ),
        },
      ),
    ).toThrow('canonical subscribe failed');
    expect(counts.projectionStops).toBeGreaterThan(0);
    expect(dispose).toHaveBeenCalled();
  } finally {
    graphSubscription.mockRestore();
    dispose.mockRestore();
    await mounted.close();
  }
});
