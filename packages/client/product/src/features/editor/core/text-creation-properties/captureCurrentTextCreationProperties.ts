import type { BaseNode } from '@repo/engine/nodes';
import {
  nodeSceneTarget,
  resolveSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { captureTextCreationProperties } from './captureTextCreationProperties';
import type { TextCreationPropertiesResolution } from './resolveTextCreationProperties';

function isCurrentVariableResolvable(reference: string): boolean {
  const store = getCurrentDoc()?.variableStore;
  if (!store) return false;
  try {
    return store.resolve(reference).kind === 'Resolved';
  } catch {
    return false;
  }
}

function currentNodes(targets: Iterable<SceneTarget>): readonly BaseNode[] {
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

/**
 * Capture an exact local canvas selection. Non-text targets are ignored by the
 * resolver; a selection with no text, mixed values, or an invalid variable
 * binding therefore preserves the previous sticky snapshot.
 */
export function captureCanvasTextCreationProperties(
  targets: Iterable<SceneTarget>,
): TextCreationPropertiesResolution {
  return captureTextCreationProperties({
    nodes: currentNodes(targets),
    isVariableResolvable: isCurrentVariableResolvable,
  });
}

/**
 * Capture the live ProseMirror cursor/range. The active node id travels with
 * the view so a page transition can sample the old source before the scene
 * graph is repointed.
 */
export function captureActiveTextCreationProperties(): TextCreationPropertiesResolution {
  const context = getActiveTextEditingContext();
  if (!context) return { status: 'unsupported' };

  return captureTextCreationProperties({
    nodes: currentNodes([nodeSceneTarget(context.nodeId)]),
    activeEditor: {
      nodeId: context.nodeId,
      state: context.view.state,
    },
    isVariableResolvable: isCurrentVariableResolvable,
  });
}

/**
 * Capture a successfully committed product-owned text edit. Callers invoke
 * this only after their workspace action resolves so a rolled-back graph write
 * can never leak into the session-scoped creation snapshot. Range operations
 * prefer the active ProseMirror selection; whole-node operations resolve the
 * edited canvas nodes directly.
 */
export function captureEditedTextCreationProperties(
  nodeIds: readonly string[],
  source: 'active-editor' | 'canvas',
): TextCreationPropertiesResolution {
  if (source === 'active-editor') {
    const context = getActiveTextEditingContext();
    if (context && nodeIds.includes(context.nodeId)) {
      return captureActiveTextCreationProperties();
    }
  }
  return captureCanvasTextCreationProperties(nodeIds.map(nodeSceneTarget));
}
