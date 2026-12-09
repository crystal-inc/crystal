/**
 * The Delete key removes through the renderer's own commit path, and that
 * commit settles what the removal changed exactly as the editor's removal
 * operation does: the document equals a full propagation.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  propagateAllValueSources,
  setPropertySource,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import { removeNodesPreservingComponentInstances } from '@repo/workspace/operations';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  nodeSceneTarget,
  resolveSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import { handleDelete } from '../../../../../../renderer/src/shortcuts/actions';
import type { SharedEngineContext } from '@repo/renderer';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';

vi.mock('@/shared/stores/theme', () => ({
  useAppThemeStore: { getState: () => ({ theme: 'light' }) },
}));

const detaches: (() => void)[] = [];
function release(): void {
  for (const detach of detaches.splice(0)) detach();
  useSelectionStore.getState().clearSelection();
  useActivePageStore.getState().setActivePageId(null);
  setCurrentDoc(null);
}
afterEach(release);

const NESTED = componentLayerId('nested');
const LAYER = componentLayerId('x-layer');
const target: SceneTarget = {
  kind: 'instance-layer',
  instanceId: 'i',
  layerPath: [NESTED, LAYER],
};

/** `i`'s slot shows C, whose default variant is themed dark (0.6); its second is not (0.2). */
async function build(workspaceId: string): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId });
  for (const [setId, source] of [
    ['light-set', '0.2'],
    ['dark-set', '0.6'],
  ] as const) {
    doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
    const tokenId = parseTokenId(`${setId}-size`);
    doc.tokenStore.setToken(setId, tokenId, {
      id: tokenId,
      setId,
      path: 'size',
      name: 'size',
      type: 'number',
      value: { type: 'number', source },
    });
  }
  doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  for (const [id, on, off] of [
    ['light', 'light-set', 'dark-set'],
    ['dark', 'dark-set', 'light-set'],
  ] as const)
    doc.tokenThemeStore.createTokenTheme({
      id,
      name: id,
      groupId: 'scheme',
      sets: [
        { setId: on, status: 'enabled' },
        { setId: off, status: 'disabled' },
      ],
    });
  doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  await doc.atomic('Seed', () => {
    for (const id of ['b', 'c', 'a']) {
      graph.addNode(
        Object.assign(
          createTestNode('frame', {
            componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
            ...(id === 'a'
              ? {
                  componentPropertyDefs: {
                    definitions: [
                      {
                        id: 'slot',
                        name: 'Slot',
                        type: 'instanceSwap',
                        defaultValue: 'b',
                      },
                    ],
                  },
                }
              : {}),
          }),
          { id },
        ),
      );
      graph.addNode(
        Object.assign(
          createTestNode('frame', { componentVariant: { coordinates: {} } }),
          { id: `${id}-v` },
        ),
        id,
      );
      if (id === 'a') {
        graph.addNode(
          Object.assign(
            createTestNode('frame', {
              componentLayer: { id: NESTED },
              instance: { componentSetId: 'b', variantId: 'b-v' },
              componentPropertyRefs: { mainComponent: 'slot' },
            }),
            { id: 'nested' },
          ),
          'a-v',
        );
      } else {
        graph.addNode(
          Object.assign(
            createTestNode('rect', {
              componentLayer: { id: LAYER },
              ...(id === 'c'
                ? { themeOverrides: { overrides: { scheme: 'dark' } } }
                : {}),
            }),
            { id: `${id}-child` },
          ),
          `${id}-v`,
        );
      }
    }
    graph.addNode(
      Object.assign(
        createTestNode('frame', { componentVariant: { coordinates: {} } }),
        { id: 'c-v2' },
      ),
      'c',
    );
    graph.addNode(
      Object.assign(createTestNode('rect', { componentLayer: { id: LAYER } }), {
        id: 'c-child2',
      }),
      'c-v2',
    );
    graph.addNode(
      Object.assign(
        createTestNode('frame', {
          instance: { componentSetId: 'a', variantId: 'a-v' },
          instanceOverrides: { properties: [] },
          componentProperties: { values: { slot: 'c' } },
        }),
        { id: 'i' },
      ),
    );
  });
  const bound = await new WorkspaceActionRunner(doc).run('Bind', (mutation) => {
    setPropertySource(doc, mutation, {
      pageId: page.id,
      sceneTarget: target,
      bindingTarget: { kind: 'appearance', field: 'opacity' },
      authoredSource: '{size}',
    });
    propagateAllValueSources(doc, mutation);
  });
  if (!bound.ok) throw bound.error.cause;
  return doc;
}

function opacity(doc: WorkspaceDoc): number | undefined {
  const page = doc.getPages()[0]!;
  return resolveSceneTarget({
    pageId: page.id,
    graph: page.sceneGraph,
    components: doc.componentIndex,
    target,
  })?.node.components.appearance.opacity;
}

describe('Delete key removal', () => {
  it("of a swapped set's default variant writes what a full propagation writes", async () => {
    const full = await build(`delete-settle-full-${crypto.randomUUID()}`);
    const doc = await build(`delete-settle-${crypto.randomUUID()}`);
    try {
      expect(opacity(doc)).toBe(0.6);
      const result = await new WorkspaceActionRunner(full).run(
        'Delete',
        (mutation) => {
          removeNodesPreservingComponentInstances(full, mutation, {
            pageId: full.getPages()[0]!.id,
            nodeIds: ['c-v'],
          });
          propagateAllValueSources(full, mutation);
        },
      );
      if (!result.ok) throw result.error.cause;

      const page = doc.getPages()[0]!;
      setCurrentDoc(doc);
      detaches.push(attachSceneGraph(page.sceneGraph));
      useActivePageStore.getState().setActivePageId(page.id);
      const state = createStateProvider();
      state.select([nodeSceneTarget('c-v')]);
      await handleDelete({ state } as unknown as SharedEngineContext);

      expect(page.sceneGraph.getNode('c-v')).toBeUndefined();
      expect(opacity(full)).toBe(0.2);
      expect(opacity(doc)).toBe(opacity(full));
      expect(doc.undo.undoStackLength).toBeGreaterThan(0);
    } finally {
      release();
      await doc.destroy();
      await full.destroy();
    }
  });
});
