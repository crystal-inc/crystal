import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';
import {
  createCreationPropertyCaptureContext,
  creationPropertyNodes,
} from '../creation-property-memory/currentCreationPropertyContext';
import { nodeSceneTarget, type SceneTarget } from '@repo/engine/scene';
import {
  currentCreationPropertyNodes,
  isCurrentTokenResolvable,
} from '@/features/editor/core/creation-property-memory/currentCreationPropertyContext';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { captureTextCreationProperties } from './captureTextCreationProperties';
import type { TextCreationPropertiesResolution } from './resolveTextCreationProperties';

/**
 * Capture an exact local canvas selection. Non-text targets are ignored by the
 * resolver; a selection with no text, mixed values, or an invalid token
 * binding therefore preserves the previous sticky snapshot.
 */
export function captureCanvasTextCreationProperties(
  targets: Iterable<SceneTarget>,
): TextCreationPropertiesResolution {
  return captureTextCreationProperties({
    nodes: currentCreationPropertyNodes(targets),
    isTokenResolvable: isCurrentTokenResolvable,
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
    isTokenResolvable: isCurrentTokenResolvable,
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
  scene?: WorkspaceSceneContext,
): TextCreationPropertiesResolution {
  if (scene) {
    const capture = createCreationPropertyCaptureContext(
      scene.doc,
      scene.page,
      scene.graph,
    );
    const context = getActiveTextEditingContext();
    const ownsEditor =
      context &&
      nodeIds.includes(context.nodeId) &&
      scene.graph.getNode(context.nodeId)?.components.text?.doc ===
        context.fragment;
    return captureTextCreationProperties({
      nodes: creationPropertyNodes(nodeIds.map(nodeSceneTarget), capture),
      isTokenResolvable: capture.isTokenResolvable,
      ...(source === 'active-editor' && ownsEditor
        ? {
            activeEditor: { nodeId: context.nodeId, state: context.view.state },
          }
        : {}),
    });
  }
  if (source === 'active-editor') {
    const context = getActiveTextEditingContext();
    if (context && nodeIds.includes(context.nodeId)) {
      return captureActiveTextCreationProperties();
    }
  }
  return captureCanvasTextCreationProperties(nodeIds.map(nodeSceneTarget));
}
