import { validateSourceIR } from '@repo/engine/import';
import type { BaseNode } from '@repo/engine/nodes';
import { SceneGraph, type ComponentIndexReader } from '@repo/engine/scene';
import * as Y from 'yjs';
import { ComponentRegistry } from '../indexes/ComponentRegistry';
import { SourceImportValidationError } from './finalizeSourceImport';

export interface TransientSourceImportScene {
  readonly pageId: string;
  readonly graph: SceneGraph;
  readonly components: ComponentIndexReader;
}

export interface TransientSourceImportResources {
  readonly rootIds?: readonly string[];
  readonly assets?: ReadonlyMap<string, Uint8Array>;
  readonly imageNodeAssets?: ReadonlyMap<string, string>;
}

/**
 * Build one validated import page in a workspace-owned, throwaway scene.
 * Production import adapters can run pure projection before their one real
 * commit without constructing Engine/Yjs aggregates or bypassing parenting
 * validation in Product code.
 */
export function withTransientSourceImportScene<Result>(
  pageId: string,
  nodes: readonly BaseNode[],
  resources: TransientSourceImportResources,
  useScene: (scene: TransientSourceImportScene) => Result,
): Result {
  const validation = validateSourceIR({
    pages: [
      {
        meta: { name: 'Transient source import' },
        nodes,
        rootIds:
          resources.rootIds ??
          nodes.filter((node) => node.parentId === null).map((node) => node.id),
        imageNodeAssets: resources.imageNodeAssets ?? new Map(),
      },
    ],
    assets: resources.assets ?? new Map(),
    warnings: [],
  });
  if (!validation.ok) {
    throw new SourceImportValidationError(validation.problems);
  }

  const ydoc = new Y.Doc();
  const graph = new SceneGraph(
    ydoc,
    ydoc.getMap<Y.Map<unknown>>('transient-source-import'),
    pageId,
  );
  const components = new ComponentRegistry();
  try {
    graph.batchUpdate(() => {
      for (const node of nodes) {
        // validateSourceIR already ran the canonical, indexed parenting walk.
        // Repeating graph-relative descendant validation inside this active
        // batch would turn a legal 10k-node import into quadratic work.
        graph.addNode(node, node.parentId);
      }
    });
    components.rebuildPage(pageId, graph);
    return useScene({ pageId, graph, components });
  } finally {
    components.removePage(pageId);
    graph.destroy();
    ydoc.destroy();
  }
}
