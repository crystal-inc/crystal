import { act, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { renderEditorFixture } from './_editorFixture';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
const counts = vi.hoisted(() => ({
  targetRequested: 0,
  styleQueries: 0,
  collectionCalls: 0,
  registryCallbacks: 0,
}));
vi.mock('@repo/engine/scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/engine/scene')>();
  return {
    ...actual,
    resolveSceneTargets: (
      ...args: Parameters<typeof actual.resolveSceneTargets>
    ) => {
      counts.targetRequested += args[0].targets.length;
      return actual.resolveSceneTargets(...args);
    },
    resolveStyleTargetIds: (
      ...args: Parameters<typeof actual.resolveStyleTargetIds>
    ) => {
      counts.styleQueries++;
      return actual.resolveStyleTargetIds(...args);
    },
    resolveInstanceCollectionItemsFromSource: (
      ...args: Parameters<
        typeof actual.resolveInstanceCollectionItemsFromSource
      >
    ) => {
      counts.collectionCalls++;
      return actual.resolveInstanceCollectionItemsFromSource(...args);
    },
  };
});
const reset = () => {
  for (const key of Object.keys(counts)) Reflect.set(counts, key, 0);
};
for (const n of [1, 2, 400, 6400, 10000])
  it(
    'actual canonical inspector diagnostic N' + n,
    async () => {
      const nodes = Array.from({ length: n }, (_, i) =>
        createNode('rect', {
          transform: { x: i * 20, y: 0, width: 15, height: 10, rotation: 0 },
        }),
      );
      let releaseRegistry = () => {};
      const mounted = await renderEditorFixture(<PrimaryPropertiesPanel />, {
        nodes,
        beforeAttach: (doc) => {
          const registry = doc.componentRegistry,
            original = registry.subscribeComponentIndex;
          vi.spyOn(registry, 'subscribeComponentIndex').mockImplementation(
            (listener) =>
              original.call(registry, (change) => {
                counts.registryCallbacks++;
                listener(change);
              }),
          );
          releaseRegistry = registry.subscribeComponentIndex(() => {});
        },
      });
      try {
        const graph = mounted.doc.getPages()[0]!.sceneGraph;
        for (const control of ['XY', 'appearance', 'width'] as const) {
          reset();
          act(() =>
            graph.batchUpdate(() => {
              for (const node of nodes) {
                if (control === 'XY') {
                  const t = graph.getNode(node.id)!.components.transform;
                  graph.updateComponent(node.id, 'transform', {
                    x: t.x + 10,
                    y: t.y + 30,
                  });
                } else if (control === 'appearance')
                  graph.updateComponent(node.id, 'appearance', {
                    opacity: 0.5,
                  });
                else graph.updateComponent(node.id, 'transform', { width: 16 });
              }
            }),
          );
          if (control === 'XY') {
            expect(counts.styleQueries).toBe(0);
            expect(counts.collectionCalls).toBe(0);
            expect(counts.targetRequested).toBe(0);
            expect(counts.registryCallbacks).toBe(1);
          } else {
            expect(counts.styleQueries).toBeGreaterThan(0);
            expect(counts.collectionCalls).toBe(3 * n);
          }
          expect((screen.getByLabelText('Y') as HTMLInputElement).value).toBe(
            '30',
          );
          expect(graph.getAllNodes().size).toBe(n);
          expect(mounted.container.textContent).toContain('Fill');
          if (control === 'XY')
            for (const node of nodes)
              expect(graph.getNode(node.id)!.components.transform.y).toBe(30);
        }
      } finally {
        releaseRegistry();
        await mounted.close();
        vi.restoreAllMocks();
      }
    },
    60000,
  );
