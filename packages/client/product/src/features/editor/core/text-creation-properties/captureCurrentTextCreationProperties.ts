import { nodeSceneTarget, type SceneTarget } from '@repo/engine/scene';
import {
  currentCreationPropertyNodes,
  isCurrentVariableResolvable,
} from '@/features/editor/core/creation-property-memory/currentCreationPropertyContext';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { captureTextCreationProperties } from './captureTextCreationProperties';
import type { TextCreationPropertiesResolution } from './resolveTextCreationProperties';

/**
 * Capture an exact local canvas selection. Non-text targets are ignored by the
 * resolver; a selection with no text, mixed values, or an invalid variable
 * binding therefore preserves the previous sticky snapshot.
 */
export function captureCanvasTextCreationProperties(
  targets: Iterable<SceneTarget>,
): TextCreationPropertiesResolution {
  return captureTextCreationProperties({
    nodes: currentCreationPropertyNodes(targets),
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
    nodes: currentCreationPropertyNodes([nodeSceneTarget(context.nodeId)]),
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
