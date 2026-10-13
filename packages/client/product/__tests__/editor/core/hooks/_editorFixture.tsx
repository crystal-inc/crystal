import { StrictMode, type ReactElement } from 'react';
import type { BaseNode } from '@repo/engine/nodes';
import {
  LocalScene,
  nodeSceneTarget,
  type SceneGraph,
} from '@repo/engine/scene';
import { getWorldTransform, nodeWorldAffine } from '@repo/engine/geometry';
import type { WorkspaceDoc } from '@repo/workspace';
import { SceneLiveEditSession } from '@repo/renderer';
import { PreparedDragTranslation } from '../../../../../../renderer/src/interactions/gestures/NodeDragInteraction/PreparedDragTranslation';
import { NodeLiveEditSession } from '../../../../../../renderer/src/interactions/NodeLiveEditSession';
import { renderWithDoc } from '@test/_test-utils';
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
  getCurrentPresence,
} from '@/features/editor/core/engine/presenceProvider';

/** Real editor composition shared by inspector tests; individual cases retain
 * their source replacements, StrictMode boundaries and semantic assertions. */
export async function renderEditorFixture(
  ui: ReactElement,
  options: {
    nodes: readonly BaseNode[];
    ids?: readonly string[];
    strict?: boolean;
    beforeAttach?: (doc: WorkspaceDoc) => void;
    setup?: (graph: SceneGraph, local: LocalScene) => void;
  },
) {
  let detach = () => {},
    local!: LocalScene;
  const mounted = await renderWithDoc(
    options.strict ? <StrictMode>{ui}</StrictMode> : ui,
    {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.batchUpdate(() => {
          for (const node of options.nodes)
            page.sceneGraph.addNode(node, node.parentId);
        });
        options.beforeAttach?.(doc);
        detach = attachSceneGraph(page.sceneGraph);
        local = new LocalScene(page.sceneGraph);
        setCurrentLocalScene(local);
        options.setup?.(page.sceneGraph, local);
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore
          .getState()
          .setSelection(
            (options.ids ?? options.nodes.map((node) => node.id)).map(
              nodeSceneTarget,
            ),
          );
      },
    },
  );
  const page = mounted.doc.getPages()[0]!;
  return {
    ...mounted,
    page,
    graph: page.sceneGraph,
    local,
    async close() {
      mounted.unmount();
      clearLocalPresence();
      useSelectionStore.getState().setSelection([]);
      useActivePageStore.setState({ activePageId: null });
      setCurrentLocalScene(null);
      detach();
      useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
      setCurrentDoc(null);
      await mounted.doc.destroy();
    },
  };
}

export function createNodePresenceSession(
  local: LocalScene,
  kind: 'drag' | 'resize' | 'local-transform' = 'drag',
) {
  return new NodeLiveEditSession({
    presence: getCurrentPresence(),
    state: createStateProvider(),
    localScene: local.forOwner(Symbol('test')),
    overlay: 'presence',
    kind,
  });
}

export function prepareEditorDrag(
  { graph, local }: { graph: SceneGraph; local: LocalScene },
  ids: readonly string[],
) {
  const primaryId = ids[0]!;
  const start = getWorldTransform(graph, primaryId);
  const prepared = PreparedDragTranslation.prepare({
    graph,
    sourceGraph: graph,
    sourceVersion: graph.getVersion(),
    primaryId,
    primaryStart: start,
    otherStarts: new Map(
      ids.slice(1).map((id) => [id, getWorldTransform(graph, id)]),
    ),
    carriedIds: new Set(ids),
    autoLayoutAffine: (id) => nodeWorldAffine(graph, id),
  });
  if (!prepared) throw new Error('Prepared editor drag is unavailable');
  return { start, prepared, session: createNodePresenceSession(local) };
}

export function createEditorPresenceSession() {
  return new SceneLiveEditSession({
    state: createStateProvider(),
    preview: {
      kind: 'presence',
      presence: getCurrentPresence(),
      gestureKind: 'drag',
    },
  });
}
