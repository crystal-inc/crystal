/**
 * An Option/Alt-drag's copy is a `LocalScene` ghost, and the gesture SELECTS
 * it. The properties panel is the one surface that describes what the gesture
 * is currently CARRYING, so it resolves its targets against the effective
 * scene — committed graph merged with the overlay — and shows the copy with
 * its live position, exactly as an ordinary Move already does.
 *
 * The boundary the ghost keeps is asserted here too: Layers reads the
 * committed graph and must still show ONE entry while the copy is held. A
 * ghost that leaked into the layer tree would be the regression these tests
 * exist to catch.
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  act,
  cleanup,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { Layers } from '@/features/editor/ui/layers';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneNodes,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { clearLocalPresence } from '@/features/editor/core/engine/presenceProvider';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { renderWithDoc } from '../../../_test-utils';

const DUPLICATE_OWNER = Symbol('duplicate-drag');

afterEach(() => {
  cleanup();
  clearLocalPresence();
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
  setCurrentLocalScene(null);
});

function inputValue(name: string): string {
  return (screen.getByLabelText(name) as HTMLInputElement).value;
}

function PanelWithLayers() {
  return (
    <div>
      <Layers.Provider>
        <Layers.Tree />
      </Layers.Provider>
      <PrimaryPropertiesPanel />
    </div>
  );
}

/** The committed source plus the held copy, published exactly as the drag does. */
async function renderHeldCopy() {
  let overlay!: ReturnType<LocalScene['forOwner']>;
  const rendered = await renderWithDoc(<PanelWithLayers />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      page.sceneGraph.addNode({
        ...createTestNode('rect', {
          transform: { x: 10, y: 20, width: 100, height: 80 },
        }),
        id: 'source',
        name: 'Source',
      });
      attachSceneGraph(page.sceneGraph);
      useActivePageStore.setState({ activePageId: page.id });
      const localScene = new LocalScene(page.sceneGraph);
      setCurrentLocalScene(localScene);
      overlay = localScene.forOwner(DUPLICATE_OWNER);
      overlay.addGhost(
        {
          ...createTestNode('rect', {
            transform: { x: 60, y: 90, width: 100, height: 80 },
          }),
          id: 'copy',
          name: 'Source copy',
        },
        null,
      );
      useSelectionStore.getState().setSelection([nodeSceneTarget('copy')]);
    },
  });
  return { ...rendered, overlay };
}

describe('PropertiesPanel — the copy an Option-drag is carrying', () => {
  it('describes a copy that exists only on the overlay', async () => {
    await renderHeldCopy();

    await waitFor(() => {
      expect(inputValue('X')).toBe('60');
      expect(inputValue('Y')).toBe('90');
      expect(inputValue('Width')).toBe('100');
      expect(inputValue('Height')).toBe('80');
    });
  });

  it('follows the copy as the drag moves it', async () => {
    const { overlay } = await renderHeldCopy();
    await waitFor(() => expect(inputValue('X')).toBe('60'));

    act(() => {
      overlay.overrideNode('copy', { transform: { x: 140, y: 210 } });
    });

    await waitFor(() => {
      expect(inputValue('X')).toBe('140');
      expect(inputValue('Y')).toBe('210');
    });
  });

  it('leaves the committed readers blind to the copy', async () => {
    await renderHeldCopy();
    // Wait for the panel to describe the ghost, so the assertions below are
    // taken at the one moment the overlay demonstrably carries it.
    await waitFor(() => expect(inputValue('X')).toBe('60'));

    expect(
      screen.getAllByRole('treeitem').map((item) => item.textContent),
    ).toEqual([expect.stringContaining('Source')]);
    expect(screen.queryByRole('treeitem', { name: 'Source copy' })).toBeNull();

    const { result } = renderHook(() => useSceneNodes(['source', 'copy']));
    expect(result.current.map(({ id }) => id)).toEqual(['source']);
  });

  it('shows the committed copy once the drag lands it', async () => {
    const rendered = await renderHeldCopy();
    await waitFor(() => expect(inputValue('X')).toBe('60'));
    const page = rendered.doc.getPages()[0]!;

    act(() => {
      page.sceneGraph.addNode({
        ...createTestNode('rect', {
          transform: { x: 60, y: 90, width: 100, height: 80 },
        }),
        id: 'copy',
        name: 'Source copy',
      });
      rendered.overlay.clear();
    });

    await waitFor(() => {
      expect(inputValue('X')).toBe('60');
      expect(screen.getAllByRole('treeitem')).toHaveLength(2);
    });
  });

  it('is unchanged for a committed node, with or without a live scene', async () => {
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('rect', {
            transform: { x: 11, y: 22, width: 100, height: 80 },
          }),
          id: 'committed',
        });
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore
          .getState()
          .setSelection([nodeSceneTarget('committed')]);
      },
    });

    await waitFor(() => {
      expect(inputValue('X')).toBe('11');
      expect(inputValue('Y')).toBe('22');
    });

    const page = rendered.doc.getPages()[0]!;
    act(() => setCurrentLocalScene(new LocalScene(page.sceneGraph)));
    await waitFor(() => expect(inputValue('X')).toBe('11'));

    act(() => setCurrentLocalScene(null));
    await waitFor(() => expect(inputValue('X')).toBe('11'));
  });

  it('keeps reading the committed node while the overlay overrides it', async () => {
    // An overridden real node is merged into a fresh object on every overlay
    // read; reading it back would loop the panel's external-store snapshot.
    let overlay!: ReturnType<LocalScene['forOwner']>;
    await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createTestNode('rect', {
            transform: { x: 11, y: 22, width: 100, height: 80 },
          }),
          id: 'committed',
        });
        attachSceneGraph(page.sceneGraph);
        useActivePageStore.setState({ activePageId: page.id });
        const localScene = new LocalScene(page.sceneGraph);
        setCurrentLocalScene(localScene);
        overlay = localScene.forOwner(DUPLICATE_OWNER);
        useSelectionStore
          .getState()
          .setSelection([nodeSceneTarget('committed')]);
      },
    });
    await waitFor(() => expect(inputValue('X')).toBe('11'));

    act(() => {
      overlay.overrideNode('committed', { transform: { x: 300 } });
    });

    await waitFor(() => expect(inputValue('X')).toBe('11'));
  });
});
