/**
 * Prototype mode in the properties panel: it outlives the selection, and with
 * nothing selected the panel lists the page's flows.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { usePropertiesPanelModeStore } from '@/features/editor/core/stores/propertiesPanelMode';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { clearLocalPresence } from '@/features/editor/core/engine/presenceProvider';
import {
  NO_FLOWS_MESSAGE,
  NO_SCREENS_MESSAGE,
} from '@/features/editor/ui/properties/sections/PrototypePageSection';
import {
  publishCurrentCanvasEngine,
  type CanvasEngineResetPort,
} from '@/features/editor/core/engine/currentCanvasEngine';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { stopPrototype } from '@/features/editor/core/prototype/prototypePlayback';
import { usePrototypePlayStore } from '@/features/editor/core/stores/prototypePlay';
import { registerLiveTestScene } from '../../../_sceneTargetTestUtils';
import { renderWithDoc } from '../../../_test-utils';

let closeCanvas = () => {};
afterEach(() => {
  closeCanvas();
  closeCanvas = () => {};
  cleanup();
  clearLocalPresence();
  usePropertiesPanelModeStore.setState({ mode: 'design' });
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

async function renderPanel(options: {
  screens?: readonly string[];
  selected?: string;
}) {
  const screens = options.screens ?? ['Home', 'Detail', 'Cart'];
  const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      screens.forEach((name, i) =>
        page.sceneGraph.addNode({
          ...createTestNode('frame', {
            transform: { x: i * 500, y: 0, width: 300, height: 400 },
          }),
          id: name.toLowerCase(),
          name,
        }),
      );
      attachSceneGraph(page.sceneGraph);
      useActivePageStore.setState({ activePageId: page.id });
      if (options.selected)
        useSelectionStore
          .getState()
          .setSelection([nodeSceneTarget(options.selected)]);
    },
  });
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  const flowOf = (id: string) =>
    graph.getNode(id)?.components.prototype?.flowStart;
  return { ...rendered, graph, flowOf };
}

/** A canvas a flow can play on: its engine is the boundary jsdom has none of. */
function openCanvas(doc: WorkspaceDoc) {
  setCurrentDoc(doc);
  const { release } = registerLiveTestScene(doc);
  publishCurrentCanvasEngine({
    id: 'test-canvas',
    play: { start: () => () => {} },
  } as unknown as CanvasEngineResetPort);
  closeCanvas = () => {
    stopPrototype();
    publishCurrentCanvasEngine(null);
    release();
  };
}

const prototypeMode = () =>
  act(() => usePropertiesPanelModeStore.setState({ mode: 'prototype' }));

describe('Prototype mode', () => {
  it('shows nothing with no selection in Design mode', async () => {
    await renderPanel({});
    expect(screen.queryByRole('button', { name: 'Prototype' })).toBeNull();
  });

  it('keeps the mode and the panel when the selection is cleared', async () => {
    const { user } = await renderPanel({ selected: 'home' });
    await user.click(await screen.findByRole('button', { name: 'Prototype' }));
    act(() => useSelectionStore.getState().clearSelection());
    expect(
      await screen.findByRole('button', { name: 'Prototype', pressed: true }),
    ).toBeTruthy();
    expect(screen.getByText(NO_FLOWS_MESSAGE)).toBeTruthy();
    // The Design tab is still the way out.
    await user.click(screen.getByRole('button', { name: 'Design' }));
    expect(usePropertiesPanelModeStore.getState().mode).toBe('design');
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Prototype' })).toBeNull(),
    );
  });

  it('says how to start when the page has no screen', async () => {
    await renderPanel({ screens: [] });
    prototypeMode();
    expect(await screen.findByText(NO_SCREENS_MESSAGE)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Add flow' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe('Flow list', () => {
  async function addFlowOn(
    user: Awaited<ReturnType<typeof renderPanel>>['user'],
    screenName: string,
  ) {
    await user.click(screen.getByRole('button', { name: 'Add flow' }));
    await user.click(
      await screen.findByRole('menuitem', {
        name: `Start a flow on ${screenName}`,
      }),
    );
  }

  it('starts flows named after the smallest free Flow N', async () => {
    const { user, flowOf, graph } = await renderPanel({});
    prototypeMode();
    await addFlowOn(user, 'Detail');
    await waitFor(() => expect(flowOf('detail')).toEqual({ name: 'Flow 1' }));
    const row = await screen.findByRole('group', { name: 'Flow 1' });
    expect(row.textContent).toContain('Detail');

    act(() =>
      graph.updateComponent('home', 'prototype', {
        interactions: [],
        flowStart: { name: 'Flow 3' },
      }),
    );
    await addFlowOn(user, 'Cart');
    await waitFor(() => expect(flowOf('cart')).toEqual({ name: 'Flow 2' }));
    // Rows follow page order; a screen that starts a flow is not offered again.
    expect(
      screen
        .getAllByRole('group')
        .map((group) => group.getAttribute('aria-label'))
        .filter((name) => name !== 'Properties mode'),
    ).toEqual(['Flow 3', 'Flow 1', 'Flow 2']);
    expect(
      (screen.getByRole('button', { name: 'Add flow' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('renames a flow from its menu, and Escape keeps the name', async () => {
    const { user, flowOf, graph } = await renderPanel({});
    act(() =>
      graph.updateComponent('home', 'prototype', {
        interactions: [],
        flowStart: { name: 'Flow 1' },
      }),
    );
    prototypeMode();
    await user.click(
      await screen.findByRole('button', { name: 'Flow 1 options' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = await screen.findByLabelText('Flow name');
    await user.clear(field);
    await user.type(field, 'Onboarding{Enter}');
    await waitFor(() => expect(flowOf('home')).toEqual({ name: 'Onboarding' }));
    expect(
      await screen.findByRole('group', { name: 'Onboarding' }),
    ).toBeTruthy();

    await user.click(
      screen.getByRole('button', { name: 'Onboarding options' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const again = await screen.findByLabelText('Flow name');
    await user.clear(again);
    await user.type(again, 'Checkout{Escape}');
    expect(screen.queryByLabelText('Flow name')).toBeNull();
    expect(flowOf('home')).toEqual({ name: 'Onboarding' });
  });

  it('removes a flow start from its menu', async () => {
    const { user, flowOf, graph } = await renderPanel({});
    act(() =>
      graph.updateComponent('detail', 'prototype', {
        interactions: [],
        flowStart: { name: 'Checkout' },
      }),
    );
    prototypeMode();
    await user.click(
      await screen.findByRole('button', { name: 'Checkout options' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Remove start' }),
    );
    await waitFor(() => expect(flowOf('detail')).toBeUndefined());
    expect(await screen.findByText(NO_FLOWS_MESSAGE)).toBeTruthy();
  });

  it('plays a flow from its start screen', async () => {
    const { doc, user, graph } = await renderPanel({});
    openCanvas(doc);
    act(() =>
      graph.updateComponent('cart', 'prototype', {
        interactions: [],
        flowStart: { name: 'Checkout' },
      }),
    );
    prototypeMode();
    const row = await screen.findByRole('group', { name: 'Checkout' });
    await user.click(
      within(row).getByRole('button', { name: 'Play Checkout' }),
    );
    expect(usePrototypePlayStore.getState().playing).toMatchObject({
      flowName: 'Checkout',
      screenId: 'cart',
    });
    act(() => stopPrototype());
    // Back in the editor, the screen the row played is the one selected.
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['cart']);
  });
});
