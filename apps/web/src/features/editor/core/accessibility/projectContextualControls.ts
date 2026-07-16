import {
  projectConnectorEndpointControls,
  projectPathVertexControls,
  projectSelectionHandleControls,
  type AccessibleContextualControl,
} from '@repo/engine/accessibility';
import { hasComponent } from '@repo/engine/nodes';
import { SELECTION_HANDLE_SIZE } from '@repo/renderer/config';
import type { AccessibilityStateProvider } from './CanvasAccessibilityController';

/**
 * Project the visible on-canvas CONTROLS into a flat list of screen-space
 * accessible controls: every selected node's selection-box resize + rotation
 * handles (and connector endpoints for lines/arrows), plus the path-vertex
 * handles of the node currently in path-edit mode.
 *
 * Handle size is read from the renderer's `SELECTION_HANDLE_SIZE` so the
 * accessibility boxes match the rendered handles exactly (no drift). Connector
 * endpoints are added only for nodes carrying a `points` component — detected via
 * `hasComponent`, never a `node.type` branch. Path vertices are gated purely on
 * `getEditingPathId()` (the same signal the renderer's `PathEditRenderer` uses),
 * so they appear exactly when the path-edit overlay is drawn.
 */
export function projectContextualControls(
  provider: AccessibilityStateProvider,
): AccessibleContextualControl[] {
  const graph = provider.getGraph();
  const viewport = provider.getViewport();
  const { selectedIds } = provider.getSelection();

  const controls: AccessibleContextualControl[] = [];
  for (const id of selectedIds) {
    const node = graph.getNode(id);
    if (!node) continue;

    controls.push(...projectSelectionHandleControls(graph, id, viewport, SELECTION_HANDLE_SIZE));
    if (hasComponent(node, 'points')) {
      controls.push(...projectConnectorEndpointControls(graph, id, viewport, SELECTION_HANDLE_SIZE));
    }
  }

  // Path-edit mode exposes the editing path node's vertex handles. The engine
  // helper no-ops for a non-path / absent node, so an unconditional call is safe.
  const editingPathId = provider.getEditingPathId();
  if (editingPathId) {
    controls.push(
      ...projectPathVertexControls(graph, editingPathId, viewport, SELECTION_HANDLE_SIZE),
    );
  }

  return controls;
}
