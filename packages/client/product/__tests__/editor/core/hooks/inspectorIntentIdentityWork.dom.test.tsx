import { act } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { SceneLiveEditSession } from '@repo/renderer';
import { renderWithDoc } from '@test/_test-utils';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import {
  clearLocalPresence,
  presenceProvider,
} from '@/features/editor/core/engine/presenceProvider';
const generation = vi.hoisted(() => ({ calls: 0, styleQueries: 0 }));
vi.mock('@repo/engine/scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/engine/scene')>();
  return {
    ...actual,
    resolveStyleTargetIds: (
      ...args: Parameters<typeof actual.resolveStyleTargetIds>
    ) => {
      generation.styleQueries++;
      return actual.resolveStyleTargetIds(...args);
    },
  };
});
vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/shared')>();
  return {
    ...actual,
    generateId: () => {
      generation.calls++;
      return actual.generateId();
    },
  };
});
it('does not rebuild style membership or assign handles when 400 selected shapes only move', async () => {
  const nodes = Array.from({ length: 400 }, (_, index) =>
    createNode('rect', {
      transform: { x: index * 20, y: 0, width: 15, height: 10, rotation: 0 },
    }),
  );
  let detach = () => {};
  const mounted = await renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      page.sceneGraph.batchUpdate(() => {
        for (const node of nodes) page.sceneGraph.addNode(node);
      });
      detach = attachSceneGraph(page.sceneGraph);
      setCurrentLocalScene(new LocalScene(page.sceneGraph));
      useActivePageStore.setState({ activePageId: page.id });
      useSelectionStore
        .getState()
        .setSelection(nodes.map((node) => nodeSceneTarget(node.id)));
    },
  });
  const session = new SceneLiveEditSession({
    state: createStateProvider(),
    preview: {
      kind: 'presence',
      presence: presenceProvider,
      gestureKind: 'drag',
    },
  });
  try {
    act(() => session.begin());
    generation.calls = 0;
    generation.styleQueries = 0;
    for (let move = 1; move <= 5; move++) {
      act(() =>
        session.preview(
          nodes.map((node) => ({
            kind: 'set-property',
            target: nodeSceneTarget(node.id),
            property: {
              kind: 'component-field',
              component: 'transform',
              path: ['x'],
            },
            value: node.components.transform.x + move,
          })),
        ),
      );
      expect(generation.calls).toBe(0);
      expect(generation.styleQueries).toBe(0);
    }
    act(() => session.cancel());
    generation.styleQueries = 0;
    act(() =>
      mounted.doc
        .getPages()[0]!
        .sceneGraph.updateComponent(nodes[0]!.id, 'appearance', {
          opacity: 0.5,
        }),
    );
    expect(generation.styleQueries).toBeGreaterThan(0);
    expect(mounted.container.textContent).toContain('Fill');
    expect(
      mounted.doc.getPages()[0]!.sceneGraph.getNode(nodes[0]!.id)?.components
        .transform.x,
    ).toBe(0);
  } finally {
    act(() => session.cancel());
    mounted.unmount();
    clearLocalPresence();
    useSelectionStore.getState().setSelection([]);
    useActivePageStore.setState({ activePageId: null });
    setCurrentLocalScene(null);
    detach();
    useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
    setCurrentDoc(null);
    await mounted.doc.destroy();
  }
});
