/**
 * While a pointer selection is pending (a press not yet released, a marquee in
 * progress) the right panel keeps what it showed before — the canvas view or
 * the previous selection's properties — and switches once the selection
 * settles. It never opens onto an empty panel.
 */

import { afterEach, expect, it } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { InteractionLayer, SelectionHandler } from '@repo/renderer';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorldTransformCache } from '@repo/engine/geometry';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useInspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { clearLocalPresence } from '@/features/editor/core/engine/presenceProvider';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { renderWithDoc } from '../../../_test-utils';
import {
  interactionContext,
  pointer,
} from '../../../editor/core/engine/_stateProviderInteractionDomFixtures';

afterEach(() => {
  useSelectionStore.getState().cancelSelectionInteraction();
  cleanup();
  clearLocalPresence();
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

/** The panel and its collapse decision, as the editor shell mounts them. */
function Inspector() {
  const content = useInspectorContent();
  return (
    <div data-testid='inspector' data-content={content}>
      <PrimaryPropertiesPanel />
    </div>
  );
}

const NODES = [
  ['a', 'A', 10],
  ['b', 'B', 60],
] as const;

async function renderCanvas(selected?: string) {
  const rendered = await renderWithDoc(<Inspector />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      for (const [id, name, x] of NODES)
        page.sceneGraph.addNode({
          ...createTestNode('rect', {
            transform: { x, y: 10, width: 20, height: 20 },
          }),
          id,
          name,
        });
      attachSceneGraph(page.sceneGraph);
      useActivePageStore.setState({ activePageId: page.id });
      useViewportStore.getState().setViewport({ x: 0, y: 0, scale: 1 });
      if (selected)
        useSelectionStore.getState().select(nodeSceneTarget(selected));
    },
  });
  const graph = rendered.doc.getPages()[0]!.sceneGraph;
  const context = interactionContext(
    createStateProvider(),
    graph,
    new WorldTransformCache(),
  );
  for (const [id, , x] of NODES)
    context.spatialIndex.insert(id, { x, y: 10, width: 20, height: 20 });
  const handler = new SelectionHandler();
  const layer = new InteractionLayer();
  layer.register(handler);
  layer.initAll(context);
  const press = (type: string, x: number, y: number) =>
    act(async () => {
      const event = pointer(type, { x, y });
      if (type === 'pointerdown') handler.onPointerDown(event, context.canvas);
      else if (type === 'pointermove')
        handler.onPointerMove(event, context.canvas);
      else await handler.onPointerUp(event, context.canvas);
    });
  return { ...rendered, press, destroy: () => layer.destroy() };
}

/** What the panel shows: the canvas view, or a named selection's properties. */
function shown(): string {
  const inspector = screen.getByTestId('inspector');
  const content = inspector.dataset.content;
  const panel = inspector.querySelector('[data-properties-panel]')!;
  if (content === 'default') {
    expect(panel.childElementCount).toBe(0);
    return 'canvas';
  }
  expect(panel.childElementCount, `empty '${content}' panel`).toBeGreaterThan(
    0,
  );
  const name = screen.queryByRole('button', { name: 'Rename selected layer' });
  return name?.textContent ?? 'multiple';
}

it('keeps the canvas view while a press on a node is held', async () => {
  const { press, destroy } = await renderCanvas();
  try {
    expect(shown()).toBe('canvas');
    await press('pointerdown', 20, 20);
    expect(useSelectionStore.getState().selection.targets.size).toBe(1);
    expect(shown()).toBe('canvas');
    await press('pointerup', 20, 20);
    expect(shown()).toBe('A');
  } finally {
    destroy();
  }
});

it('keeps the canvas view while a marquee is dragged', async () => {
  const { press, destroy } = await renderCanvas();
  try {
    await press('pointerdown', -20, -20);
    await press('pointermove', 40, 40);
    expect(useSelectionStore.getState().selection.targets.size).toBe(1);
    expect(shown()).toBe('canvas');
    await press('pointermove', 100, 40);
    expect(useSelectionStore.getState().selection.targets.size).toBe(2);
    expect(shown()).toBe('canvas');
    await press('pointerup', 100, 40);
    expect(shown()).toBe('multiple');
  } finally {
    destroy();
  }
});

it('keeps the previous selection while a marquee is dragged', async () => {
  const { press, destroy } = await renderCanvas('b');
  try {
    expect(shown()).toBe('B');
    await press('pointerdown', -20, -20);
    await press('pointermove', 40, 40);
    expect(shown()).toBe('B');
    await press('pointermove', -10, -10);
    expect(useSelectionStore.getState().selection.targets.size).toBe(0);
    expect(shown()).toBe('B');
    await press('pointermove', 40, 40);
    await press('pointerup', 40, 40);
    expect(shown()).toBe('A');
  } finally {
    destroy();
  }
});

it('keeps the previous selection while a press on another node is held', async () => {
  const { press, destroy } = await renderCanvas('b');
  try {
    await press('pointerdown', 20, 20);
    expect(shown()).toBe('B');
    await press('pointerup', 20, 20);
    expect(shown()).toBe('A');
  } finally {
    destroy();
  }
});
