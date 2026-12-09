import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createBehaviorEntry } from '@repo/engine/nodes';
import { componentLayerId } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import {
  PropertyPanelSelectionHarness,
  attachLiveTestScene,
  clearLiveTestScene,
} from '@test/_sceneTargetTestUtils';
import {
  behaviorLayerUnderInnerSource,
  seedBehaviorScene,
  seedNestedSourceScene,
} from '@test/_behaviorScene';
import { renderWithDoc } from '../../../../_test-utils';
import { BehaviorSection } from '@/features/editor/ui/properties/sections/BehaviorSection';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import * as collector from '@/features/editor/core/operations/behavior/collectAggregatedBehavior';

vi.mock(
  '@/features/editor/core/operations/behavior/collectAggregatedBehavior',
  async (importActual) => {
    const actual =
      await importActual<
        typeof import('@/features/editor/core/operations/behavior/collectAggregatedBehavior')
      >();
    return {
      ...actual,
      collectAggregatedBehaviorSteps: vi.fn(
        actual.collectAggregatedBehaviorSteps,
      ),
    };
  },
);

const collect = vi.mocked(collector.collectAggregatedBehaviorSteps);

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  collect.mockClear();
});

describe('BehaviorSection — scoped recomputation', () => {
  it('recomputes the aggregate only for a change inside the selected subtree', async () => {
    const { doc } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['page']}
        component={BehaviorSection}
      />,
      {
        setup: (doc) => {
          const graph = attachLiveTestScene(doc).sceneGraph;
          seedBehaviorScene(graph);
          graph.addNode({
            ...createTestNode('rect'),
            id: 'outside',
            name: 'outside',
          });
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    expect(await screen.findByRole('group', { name: 'Lift ×3' })).toBeTruthy();
    const settled = collect.mock.calls.length;

    act(() => graph.updateComponent('outside', 'transform', { x: 300 }));
    act(() => graph.updateNode('outside', { name: 'still outside' }));
    expect(collect.mock.calls.length).toBe(settled);

    act(() =>
      graph.addNode(
        {
          ...createTestNode('rect', {
            behavior: {
              entries: [createBehaviorEntry({ kind: 'hover', title: 'Lift' })],
            },
          }),
          id: 'c4',
          name: 'c4',
        },
        'page',
      ),
    );
    expect(await screen.findByRole('group', { name: 'Lift ×4' })).toBeTruthy();
    expect(collect.mock.calls.length).toBeGreaterThan(settled);

    const afterAdd = collect.mock.calls.length;
    act(() => graph.updateNode('bounce-layer', { name: 'Surface 2' }));
    await waitFor(() =>
      expect(collect.mock.calls.length).toBeGreaterThan(afterAdd),
    );
  });

  it('recomputes when a source nested inside the rendered component changes', async () => {
    const { doc } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['nested-page']}
        component={BehaviorSection}
      />,
      {
        setup: (doc) => {
          const graph = attachLiveTestScene(doc).sceneGraph;
          seedNestedSourceScene(graph);
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    expect(await screen.findByText('—')).toBeTruthy();
    const settled = collect.mock.calls.length;

    act(() => graph.addNode(behaviorLayerUnderInnerSource('Pulse'), 'varB'));

    expect(await screen.findByRole('group', { name: 'Pulse' })).toBeTruthy();
    expect(collect.mock.calls.length).toBeGreaterThan(settled);
  });

  it('reads the selected instance layer from the latest scene after a yield', async () => {
    function SelectedInstanceBehavior() {
      const { targets } = useResolvedSceneTargets(
        [
          {
            kind: 'instance-layer',
            instanceId: 'i',
            layerPath: [componentLayerId('bounce')],
          },
        ],
        'except-position',
      );
      return (
        <BehaviorSection selection={createPropertyPanelSelection(targets)} />
      );
    }
    const tasks: (() => void)[] = [];
    const schedule = vi
      .spyOn(MAIN_THREAD_WRITE_SLICES, 'yield')
      .mockImplementation(() => new Promise((resolve) => tasks.push(resolve)));
    let time = performance.now();
    const clock = vi
      .spyOn(performance, 'now')
      .mockImplementation(() => (time += 2));
    try {
      const { doc } = await renderWithDoc(<SelectedInstanceBehavior />, {
        setup: (doc) => {
          seedBehaviorScene(attachLiveTestScene(doc).sceneGraph);
        },
      });
      const graph = doc.getPages()[0]!.sceneGraph;
      expect(tasks.length).toBeGreaterThan(0);
      act(() =>
        graph.updateComponent('bounce-layer', 'behavior', {
          entries: [
            createBehaviorEntry({ kind: 'press', title: 'Updated bounce' }),
          ],
        }),
      );
      for (let step = 0; tasks.length && step < 100; step++) {
        await act(async () => {
          tasks.shift()!();
        });
      }
      expect(tasks).toHaveLength(0);
      expect(screen.queryByRole('group', { name: 'Bounce' })).toBeNull();
      expect(
        screen.getByRole('group', { name: 'Updated bounce' }),
      ).toBeTruthy();
    } finally {
      clock.mockRestore();
      schedule.mockRestore();
    }
  });
});
