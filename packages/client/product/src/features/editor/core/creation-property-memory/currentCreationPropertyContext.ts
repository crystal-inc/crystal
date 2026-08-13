import type { BaseNode } from '@repo/engine/nodes';
import { resolveSceneTarget, type SceneTarget } from '@repo/engine/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useSceneStore } from '@/features/editor/core/stores/scene';

export function isCurrentVariableResolvable(reference: string): boolean {
  const store = getCurrentDoc()?.variableStore;
  if (!store) return false;
  try {
    return store.resolve(reference).kind === 'Resolved';
  } catch {
    return false;
  }
}

export function currentCreationPropertyNodes(
  targets: Iterable<SceneTarget>,
): readonly BaseNode[] {
  const graph = useSceneStore.getState().graph;
  if (!graph) return [];
  const doc = getCurrentDoc();
  const page = doc ? findScenePage(doc, graph) : undefined;

  const nodes: BaseNode[] = [];
  for (const target of targets) {
    if (target.kind === 'node') {
      const node = graph.getNode(target.nodeId);
      if (node) nodes.push(node);
      continue;
    }
    if (!doc || !page) continue;
    const resolved = resolveSceneTarget({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      target,
    });
    if (resolved) nodes.push(resolved.node);
  }
  return nodes;
}
