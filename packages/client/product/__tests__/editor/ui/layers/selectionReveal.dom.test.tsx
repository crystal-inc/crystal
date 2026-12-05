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
  const requestReveal = () =>
    createSelectionRevealRequest(
      sceneTargetKey(nodeSceneTarget('a')),
      useSelectionStore.getState().selectionCommitVersion,
      attachment,
    );
  return { detach, requestReveal };
}
it('scrolls once under StrictMode even when mount setup repeats', () => {
  const { detach, requestReveal } = revealFixture();
  const request = requestReveal();
  const scroll = vi.fn();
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
it('does not reveal a stale selection, an active gesture, or a detached document', () => {
  const { detach, requestReveal } = revealFixture();
  const scroll = vi.fn();
  const mountReveal = (request: ReturnType<typeof requestReveal>) =>
    render(
      <SelectionReveal index={40} request={request} scrollToIndex={scroll} />,
    );
  const selection = useSelectionStore.getState();
  try {
    const stale = requestReveal();
    selection.setSelection([nodeSceneTarget('b'), nodeSceneTarget('a')]);
    const staleView = mountReveal(stale);
    expect(scroll, 'newer selection still includes a').not.toHaveBeenCalled();
    staleView.unmount();

    selection.setSelection([nodeSceneTarget('a')]);
    const queued = requestReveal();
    const finish = selection.beginSelectionInteraction();
    try {
      const queuedView = mountReveal(queued);
      expect(scroll, 'a newer gesture is active').not.toHaveBeenCalled();
      queuedView.unmount();
    } finally {
      finish(false);
    }

    expect(selection.hasPendingSelectionInteraction()).toBe(false);
    const detached = requestReveal();
    detach();
    expect(useSelectionStore.getState().selectionCommitVersion).toBe(
      detached.version,
    );
    mountReveal(detached);
    expect(
      scroll,
      'the request belonged to the old document',
    ).not.toHaveBeenCalled();
  } finally {
    cleanup();
    detach();
  }
});
