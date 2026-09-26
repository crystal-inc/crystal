import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene, nodeSceneTargets } from '@repo/engine/scene';
import { uniformValue } from '@repo/shared';
import type { CanvasAutocompleteCompleteResponse } from '@repo/api-contracts';
import insertFixture from './__fixtures__/inception/insert-sibling.json';
import { renderWithDoc } from '../../_test-utils';
import { CanvasAutocomplete } from '@/features/canvas-autocomplete/CanvasAutocomplete';
import { setAutocompleteTransport } from '@/features/canvas-autocomplete/runtime/transport';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { createSceneSelection, sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';

afterEach(() => {
  cleanup();
  setAutocompleteTransport(null);
  setCurrentLocalScene(null);
  useCanvasPreferencesStore.getState().setAutocomplete('off');
  useSelectionStore.setState({ selection: createSceneSelection() });
});

async function setup() {
  const complete = vi.fn(async () => insertFixture as CanvasAutocompleteCompleteResponse);
  const report = vi.fn(async () => undefined);
  setAutocompleteTransport({ complete, report });
  useCanvasPreferencesStore.getState().setAutocomplete('on');
  let local: LocalScene | null = null;
  const result = await renderWithDoc(
    <>
      <CanvasAutocomplete />
      <input aria-label='Inspector value' />
    </>,
    {
      setup(doc) {
        const page = doc.getPages()[0]!;
        useActivePageStore.getState().setActivePageId(page.id);
        attachSceneGraph(page.sceneGraph);
        useCanvasViewportSizeStore.getState().setSize(1000, 800);
        page.sceneGraph.addNode({ ...createNode('frame', { transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 } }), id: 'f1' }, null);
        for (const [i, id] of ['a', 'b'].entries())
          page.sceneGraph.addNode(
            { ...createNode('rect', { transform: { x: i * 120, y: 0, width: 100, height: 80, rotation: 0 }, cornerRadius: { cornerRadius: uniformValue(0) } }), id },
            'f1',
          );
        local = new LocalScene(page.sceneGraph);
        setCurrentLocalScene(local);
      },
    },
  );
  const page = result.doc.getPages()[0]!;
  await act(async () => {
    useSelectionStore.getState().setSelection(nodeSceneTargets(['b']));
  });
  await screen.findByText('Tab · Esc');
  return { ...result, page, local: local!, complete, report };
}

describe('CanvasAutocomplete', () => {
  it('shows a caption for the ghost and Tab applies it as one undo entry', async () => {
    const { user, doc, page, local } = await setup();
    expect(local.size().ghosts).toBe(1);
    await user.keyboard('{Tab}');
    await waitFor(() => expect(page.sceneGraph.getNode('m1')).toBeDefined());
    expect(doc.undo.peekUndoLabel()).toBe('Autocomplete');
    expect(local.isEmpty()).toBe(true);
    expect([...sceneSelectionNodeIds(useSelectionStore.getState().selection)]).toEqual(['m1']);
  });

  it('Escape dismisses and the caption disappears', async () => {
    const { user, local, report } = await setup();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText('Tab · Esc')).toBeNull());
    expect(local.isEmpty()).toBe(true);
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ decision: 'dismissed' }));
  });

  it('Tab inside an input is left to the input', async () => {
    const { user, page, local } = await setup();
    screen.getByLabelText('Inspector value').focus();
    await user.keyboard('{Tab}');
    // Accepting clears the ghost synchronously, before the write lands.
    expect(local.size().ghosts).toBe(1);
    expect(page.sceneGraph.getNode('m1')).toBeUndefined();
  });

  it('turning the preference off removes the suggestion', async () => {
    const { local } = await setup();
    await act(async () => {
      useCanvasPreferencesStore.getState().setAutocomplete('off');
    });
    expect(screen.queryByText('Tab · Esc')).toBeNull();
    expect(local.isEmpty()).toBe(true);
  });
});
