import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { createBehaviorEntry } from '@repo/engine/nodes';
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
      collectAggregatedBehavior: vi.fn(actual.collectAggregatedBehavior),
    };
  },
);

const collect = vi.mocked(collector.collectAggregatedBehavior);

afterEach(() => {
  cleanup();
  clearLiveTestScene();
  collect.mockClear();
});

describe('BehaviorSection — scoped recomputation', () => {
  it('recomputes the aggregate only for a change inside the selected subtree', async () => {
    const { doc } = await renderWithDoc(
      <PropertyPanelSelectionHarness ids={['page']} component={BehaviorSection} />,
      {
        setup: (doc) => {
          const graph = attachLiveTestScene(doc).sceneGraph;
          seedBehaviorScene(graph);
          graph.addNode({ ...createTestNode('rect'), id: 'outside', name: 'outside' });
        },
      },
    );
    const graph = doc.getPages()[0]!.sceneGraph;
    expect(screen.getByRole('group', { name: 'Lift ×3' })).toBeTruthy();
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
    expect(collect.mock.calls.length).toBeGreaterThan(settled);
    expect(screen.getByRole('group', { name: 'Lift ×4' })).toBeTruthy();

    const afterAdd = collect.mock.calls.length;
    act(() => graph.updateNode('bounce-layer', { name: 'Surface 2' }));
    expect(collect.mock.calls.length).toBeGreaterThan(afterAdd);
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
    expect(screen.getByText('—')).toBeTruthy();
    const settled = collect.mock.calls.length;

    act(() => graph.addNode(behaviorLayerUnderInnerSource('Pulse'), 'varB'));

    expect(collect.mock.calls.length).toBeGreaterThan(settled);
    expect(screen.getByRole('group', { name: 'Pulse' })).toBeTruthy();
  });
});

