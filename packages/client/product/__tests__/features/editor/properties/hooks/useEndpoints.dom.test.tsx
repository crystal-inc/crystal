import { nodeLocalAffine } from '@repo/engine/geometry';
import type { LocalScene } from '@repo/engine/scene';
import { createAuthoredEditProjectionPublisher } from '../../../../../../../renderer/src/core/AuthoredEditProjection';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  registerLiveTestScene,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useEndpoints } from '@/features/editor/ui/properties/hooks/useEndpoints';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { createTestNode } from '@repo/engine/testing';

const liveSceneReleases: Array<() => void> = [];
afterEach(() => {
  for (const release of liveSceneReleases.splice(0)) release();
});

async function setup(): Promise<{
  doc: WorkspaceDoc;
  localScene: LocalScene;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  setCurrentDoc(doc);
  const scene = registerLiveTestScene(doc);
  liveSceneReleases.push(scene.release);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper, localScene: scene.localScene };
}

describe('useEndpoints', () => {
  it('offers independent line endpoints and commits round through the existing undo action', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode({ ...createTestNode('line'), id: 'line' });
    const { result } = renderHook(
      () => useEndpoints(useResolvedNodeTargets(['line'])),
      { wrapper },
    );
    expect(result.current.exists).toBe(true);
    expect(result.current.start).toBe('none');
    expect(result.current.end).toBe('none');
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    await act(async () => {
      result.current.setStart('round');
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(graph.getNode('line')!.components.endpoints).toEqual({
      start: 'round',
      end: 'none',
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    await act(async () => {
      doc.undo.undo();
    });
    expect(graph.getNode('line')!.components.endpoints).toEqual({
      start: 'none',
      end: 'none',
    });
  });

  it('returns the single value for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        endpoints: { start: 'arrow', end: 'circle' },
      }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useEndpoints(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.start).toBe('arrow');
    expect(result.current.end).toBe('circle');
  });

  it('returns common value across matched selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        endpoints: { start: 'arrow', end: 'none' },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        endpoints: { start: 'arrow', end: 'none' },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useEndpoints(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.start).toBe('arrow');
  });

  it('returns MIXED when values differ', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        endpoints: { start: 'arrow', end: 'none' },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        endpoints: { start: 'circle', end: 'none' },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useEndpoints(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.start).toBe(MIXED);
    expect(result.current.end).toBe('none');
  });

  it('multi-id setter applies to all ids in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        endpoints: { start: 'none', end: 'none' },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        endpoints: { start: 'none', end: 'none' },
      }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useEndpoints(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.setStart('arrow');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.endpoints?.start).toBe(
      'arrow',
    );
    expect(page.sceneGraph.getNode('b')?.components.endpoints?.start).toBe(
      'arrow',
    );
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.endpoints?.start).toBe(
      'none',
    );
    expect(page.sceneGraph.getNode('b')?.components.endpoints?.start).toBe(
      'none',
    );
  });
});

it.each(['line', 'arrow'] as const)(
  'presents %s ends left to right after rotation and edits the visible end',
  async (type) => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode({
      ...createTestNode(type, {
        transform: { width: 100, height: 1 },
        points: {
          points: [
            [0, 0.5],
            [100, 0.5],
          ],
        },
        endpoints: { start: 'arrow', end: 'round' },
      }),
      id: 'segment',
    });
    const { result } = renderHook(
      () => useEndpoints(useResolvedNodeTargets(['segment'])),
      { wrapper },
    );
    expect(result.current.start).toBe('arrow');
    await act(async () => {
      graph.updateComponent('segment', 'transform', { rotation: 180 });
    });
    await waitFor(() => expect(result.current.start).toBe('round'));
    expect(result.current.end).toBe('arrow');
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    await act(async () => {
      result.current.setStart('none');
    });
    expect(graph.getNode('segment')!.components.endpoints).toEqual({
      start: 'arrow',
      end: 'none',
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    await act(async () => {
      doc.undo.undo();
    });
    expect(result.current.start).toBe('round');
    await act(async () => {
      graph.updateComponent('segment', 'transform', { rotation: -90 });
    });
    await waitFor(() => expect(result.current.start).toBe('round'));
    await act(async () => {
      graph.updateComponent('segment', 'transform', { rotation: 90 });
    });
    await waitFor(() => expect(result.current.start).toBe('arrow'));
  },
);

it('aggregates visible ends and edits opposite logical ends atomically in a mixed-direction selection', async () => {
  const { doc, wrapper } = await setup();
  const graph = doc.getPages()[0]!.sceneGraph;
  for (const [id, reversed] of [
    ['a', false],
    ['b', true],
  ] as const) {
    graph.addNode({
      ...createTestNode('line', {
        transform: { width: 100, height: 1 },
        points: {
          points: reversed
            ? [
                [100, 0.5],
                [0, 0.5],
              ]
            : [
                [0, 0.5],
                [100, 0.5],
              ],
        },
        endpoints: reversed
          ? { start: 'round', end: 'arrow' }
          : { start: 'arrow', end: 'round' },
      }),
      id,
    });
  }
  const { result } = renderHook(
    () => useEndpoints(useResolvedNodeTargets(['a', 'b'])),
    { wrapper },
  );
  expect(result.current.start).toBe('arrow');
  expect(result.current.end).toBe('round');
  doc.undo.stopCapturing();
  const baseline = doc.undo.undoStackLength;
  await act(async () => {
    result.current.setEnd('none');
  });
  expect(graph.getNode('a')!.components.endpoints).toEqual({
    start: 'arrow',
    end: 'none',
  });
  expect(graph.getNode('b')!.components.endpoints).toEqual({
    start: 'none',
    end: 'arrow',
  });
  expect(doc.undo.undoStackLength).toBe(baseline + 1);
  await act(async () => {
    doc.undo.undo();
  });
  expect(result.current.end).toBe('round');
  await act(async () => {
    result.current.swap();
  });
  expect(result.current.start).toBe('round');
  expect(result.current.end).toBe('arrow');
});

it('follows the parent transform and uses current geometry even through a previously captured setter', async () => {
  const { doc, wrapper } = await setup();
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode({
    ...createTestNode('frame', { transform: { width: 300, height: 200 } }),
    id: 'parent',
  });
  graph.addNode(
    {
      ...createTestNode('line', {
        transform: { width: 100, height: 1 },
        points: {
          points: [
            [0, 0.5],
            [100, 0.5],
          ],
        },
        endpoints: { start: 'arrow', end: 'round' },
      }),
      id: 'segment',
    },
    'parent',
  );
  const { result } = renderHook(
    () => useEndpoints(useResolvedNodeTargets(['segment'])),
    { wrapper },
  );
  const setLeft = result.current.setStart;
  await act(async () => {
    graph.updateComponent('parent', 'transform', { rotation: 180 });
  });
  await waitFor(() => expect(result.current.start).toBe('round'));
  await act(async () => {
    setLeft('none');
  });
  expect(graph.getNode('segment')!.components.endpoints).toEqual({
    start: 'arrow',
    end: 'none',
  });
  await act(async () => {
    graph.updateComponent('segment', 'points', {
      points: [
        [100, 0.5],
        [0, 0.5],
      ],
    });
  });
  await waitFor(() => expect(result.current.start).toBe('arrow'));
});

it.each(['segment', 'parent'] as const)(
  'updates the visual order during a live %s rotation and maps edits through the same preview',
  async (rotatingId) => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode({
      ...createTestNode('frame', { transform: { width: 300, height: 200 } }),
      id: 'parent',
    });
    graph.addNode(
      {
        ...createTestNode('line', {
          transform: { width: 100, height: 1 },
          points: {
            points: [
              [0, 0.5],
              [100, 0.5],
            ],
          },
          endpoints: { start: 'arrow', end: 'round' },
        }),
        id: 'segment',
      },
      'parent',
    );
    const publisher = createAuthoredEditProjectionPublisher(
      getDocumentPresence(doc),
      'rotate-endpoints',
    );
    const { result } = renderHook(
      () =>
        useEndpoints(
          useResolvedSceneTargets(
            [nodeSceneTarget('segment')],
            'except-position',
          ).targets,
        ),
      { wrapper },
    );
    const setLeft = result.current.setStart;
    try {
      act(() =>
        publisher.publish({
          gestureId: 'rotate-endpoints',
          kind: 'rotate',
          nodeIds: [rotatingId],
          overrides: new Map([
            [
              rotatingId,
              {
                transform: {
                  ...graph.getNode(rotatingId)!.components.transform,
                  rotation: 180,
                },
              },
            ],
          ]),
        }),
      );
      expect(graph.getNode(rotatingId)!.components.transform.rotation).toBe(0);
      expect(result.current.start).toBe('round');
      await act(async () => {
        setLeft('none');
      });
      expect(graph.getNode('segment')!.components.endpoints).toEqual({
        start: 'arrow',
        end: 'none',
      });
    } finally {
      act(() => publisher.clear());
    }
    expect(result.current.start).toBe('arrow');
  },
);

it('keeps projected world geometry consistent with private dimensions during a sparse transform', async () => {
  const { doc, wrapper, localScene } = await setup();
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.addNode({
    ...createTestNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 40, rotation: 30 },
    }),
    id: 'shape',
  });
  localScene
    .forOwner('geometry', { role: 'derived-background' })
    .overrideNode('shape', { transform: { width: 153, height: 48 } });
  const publisher = createAuthoredEditProjectionPublisher(
    getDocumentPresence(doc),
    'sparse-geometry',
  );
  const { result } = renderHook(() => useResolvedNodeTargets(['shape']), {
    wrapper,
  });
  try {
    act(() =>
      publisher.publish({
        gestureId: 'sparse-geometry',
        kind: 'local-transform',
        nodeIds: ['shape'],
        // @ts-expect-error Exercise the supported sparse runtime transform transport.
        overrides: new Map([['shape', { transform: { x: 25 } }]]),
      }),
    );
    const resolved = result.current[0]!;
    expect(resolved.node.components.transform).toMatchObject({
      x: 25,
      width: 153,
      height: 48,
      rotation: 30,
    });
    expect(resolved.worldAffine).toEqual(nodeLocalAffine(resolved.node));
  } finally {
    act(() => publisher.clear());
  }
});
