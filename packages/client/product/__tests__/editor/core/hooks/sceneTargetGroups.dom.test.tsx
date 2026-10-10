import { act, renderHook } from '@testing-library/react';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  renderEditorFixture,
  createEditorPresenceSession,
} from './_editorFixture';
import {
  useSelectedScene,
  useResolvedSceneTargetGroups,
} from '@/features/editor/core/hooks/useSelectedScene';

const projection = vi.hoisted(() => ({ calls: 0 }));
vi.mock('@repo/renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/renderer')>();
  return {
    ...actual,
    projectAuthoredEditNode: (
      ...args: Parameters<typeof actual.projectAuthoredEditNode>
    ) => {
      projection.calls++;
      return actual.projectAuthoredEditNode(...args);
    },
  };
});

it.each([1, 2, 400])(
  'shares %i live selected targets and resolves overlapping additional groups once',
  async (count) => {
    const nodes = Array.from({ length: count }, () => createNode('rect'));
    const extra = createNode('rect');
    const mounted = await renderEditorFixture(<div />, {
      nodes: [...nodes, extra],
      ids: nodes.map((node) => node.id),
    });
    const hook = renderHook(
      () => {
        const latest = useSelectedScene();
        const selected = latest.targets.map(({ target }) => target);
        const groups = useResolvedSceneTargetGroups(
          {
            fill: selected,
            stroke: selected,
            reordered: [...selected].reverse(),
            extra: [
              nodeSceneTarget(extra.id),
              nodeSceneTarget(extra.id),
              nodeSceneTarget('missing'),
            ],
            empty: [],
          },
          latest.targets,
        );
        return { latest, groups };
      },
      {
        wrapper: ({ children }) => (
          <WorkspaceDocProvider value={mounted.doc}>
            {children}
          </WorkspaceDocProvider>
        ),
      },
    );
    const session = createEditorPresenceSession();
    try {
      act(() => session.begin());
      projection.calls = 0;
      act(() =>
        session.preview(
          [...nodes, extra].map((node) => ({
            kind: 'set-property',
            target: nodeSceneTarget(node.id),
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['x'],
            },
            value: 25,
          })),
        ),
      );
      const { latest, groups } = hook.result.current;
      expect(projection.calls).toBe(count + 1);
      expect(groups.fill).toBe(latest.targets);
      expect(groups.stroke).toBe(latest.targets);
      expect(groups.reordered.map(({ node }) => node.id)).toEqual(
        [...nodes].reverse().map((node) => node.id),
      );
      expect(groups.extra).toHaveLength(2);
      expect(groups.extra[0]).toBe(groups.extra[1]);
      expect(
        [...groups.fill, ...groups.extra].every(
          ({ node }) => node.components.transform.x === 25,
        ),
      ).toBe(true);
      expect(groups.empty).toEqual([]);
      act(() => session.cancel());
      expect(
        hook.result.current.groups.fill.every(
          ({ node }) => node.components.transform.x === 0,
        ),
      ).toBe(true);
      expect(
        hook.result.current.groups.extra[0]?.node.components.transform.x,
      ).toBe(0);
      act(() => mounted.doc.getPages()[0]!.sceneGraph.removeNode(extra.id));
      expect(hook.result.current.groups.extra).toEqual([]);
    } finally {
      session.cancel();
      hook.unmount();
      await mounted.close();
    }
  },
);
