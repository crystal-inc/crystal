import { StrictMode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createSelectionRevealRequest } from '@/features/editor/ui/layers/hooks/useRevealSelection';
import { SelectionReveal } from '@/features/editor/ui/layers/components/SelectionReveal';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget, sceneTargetKey } from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { Layers } from '@/features/editor/ui/layers';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  getSceneGraphAttachmentToken,
  useSceneStore,
} from '@/features/editor/core/stores/scene';

afterEach(() => {
  cleanup();
  useSelectionStore.getState().clearSelection();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

it('highlights live but reveals only the first final target after release', async () => {
  let detach = () => {};
  const mounted = await renderWithDoc(
    <Layers.Provider>
      <Layers.Tree />
    </Layers.Provider>,
    {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        graph.batchUpdate(() => {
          graph.addNode({
            ...createNode('frame'),
            id: 'frame-a',
            name: 'Frame A',
          });
          graph.addNode({
            ...createNode('frame'),
            id: 'frame-b',
            name: 'Frame B',
          });
          graph.addNode(
            { ...createNode('rect'), id: 'child-a', name: 'Child A' },
            'frame-a',
          );
          graph.addNode(
            { ...createNode('rect'), id: 'child-b', name: 'Child B' },
            'frame-b',
          );
          graph.addNode({
            ...createNode('rect'),
            id: 'outside',
            name: 'Outside',
          });
        });
        detach = attachSceneGraph(graph);
        useSelectionStore.getState().clearSelection();
      },
    },
  );
  let finish = (_committed: boolean) => {};
  try {
    expect(
      screen
        .getByRole('treeitem', { name: 'Frame A' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    act(() => {
      finish = useSelectionStore.getState().beginSelectionInteraction();
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget('child-a')], 'preview');
    });
    expect(
      screen
        .getByRole('treeitem', { name: 'Frame A' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    act(() =>
      useSelectionStore
        .getState()
        .setSelection(
          [nodeSceneTarget('child-a'), nodeSceneTarget('outside')],
          'preview',
        ),
    );
    expect(
      screen
        .getByRole('treeitem', { name: 'Outside' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    expect(
      screen
        .getByRole('treeitem', { name: 'Frame A' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    act(() =>
      useSelectionStore
        .getState()
        .setSelection(
          [
            nodeSceneTarget('child-a'),
            nodeSceneTarget('child-b'),
            nodeSceneTarget('outside'),
          ],
          'preview',
        ),
    );
    expect(
      screen
        .getByRole('treeitem', { name: 'Frame B' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    act(() => finish(true));
    expect(
      screen
        .getByRole('treeitem', { name: 'Frame A' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(
      screen
        .getByRole('treeitem', { name: 'Frame B' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    expect(
      screen
        .getByRole('treeitem', { name: 'Child A' })
        .getAttribute('aria-selected'),
    ).toBe('true');
  } finally {
    finish(false);
    mounted.unmount();
    detach();
    await mounted.doc.destroy();
  }
});

function revealFixture() {
  const graph = WorkspaceTesting.createStandaloneSceneGraph();
  for (const id of ['a', 'b']) graph.addNode({ ...createNode('rect'), id });
  const detach = attachSceneGraph(graph);
  useSelectionStore.getState().setSelection([nodeSceneTarget('a')]);
  const attachment = getSceneGraphAttachmentToken();
  if (!attachment) throw new Error('fixture is detached');
  const request = createSelectionRevealRequest(
    sceneTargetKey(nodeSceneTarget('a')),
    useSelectionStore.getState().selectionCommitVersion,
    attachment,
  );
  return { detach, request };
}
it('scrolls once under StrictMode even when mount setup repeats', () => {
  const { detach, request } = revealFixture(),
    scroll = vi.fn();
  try {
    render(
      <StrictMode>
        <SelectionReveal index={40} request={request} scrollToIndex={scroll} />
      </StrictMode>,
    );
    expect(scroll).toHaveBeenCalledExactlyOnceWith(40);
  } finally {
    cleanup();
    detach();
  }
});
it('does not scroll an old request after a newer selection still contains its target', () => {
  const { detach, request } = revealFixture(),
    scroll = vi.fn();
  try {
    useSelectionStore
      .getState()
      .setSelection([nodeSceneTarget('b'), nodeSceneTarget('a')]);
    render(
      <SelectionReveal index={40} request={request} scrollToIndex={scroll} />,
    );
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    cleanup();
    detach();
  }
});
it('does not scroll after its document was detached', () => {
  const { detach, request } = revealFixture(),
    scroll = vi.fn();
  detach();
  render(
    <SelectionReveal index={40} request={request} scrollToIndex={scroll} />,
  );
  expect(scroll).not.toHaveBeenCalled();
});

it('does not scroll a queued completed request after another gesture begins', () => {
  const { detach, request } = revealFixture(),
    scroll = vi.fn();
  const finish = useSelectionStore.getState().beginSelectionInteraction();
  try {
    render(
      <SelectionReveal index={40} request={request} scrollToIndex={scroll} />,
    );
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    finish(false);
    cleanup();
    detach();
  }
});
