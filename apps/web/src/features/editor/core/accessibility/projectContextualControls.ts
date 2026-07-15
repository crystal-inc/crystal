import {
  projectConnectorEndpointControls,
  projectSelectionHandleControls,
  type AccessibleContextualControl,
} from '@repo/engine/accessibility';
import { hasComponent } from '@repo/engine/nodes';
import { SELECTION_HANDLE_SIZE } from '@repo/renderer/config';
import type { AccessibilityStateProvider } from './CanvasAccessibilityController';

/**
 * Project every selected node's on-canvas CONTROLS (selection-box resize +
 * rotation handles, and connector endpoints for lines/arrows) into a flat list
 * of screen-space accessible controls.
 *
 * Handle size is read from the renderer's `SELECTION_HANDLE_SIZE` so the
 * accessibility boxes match the rendered handles exactly (no drift). Connector
 * endpoints are added only for nodes carrying a `points` component — detected via
 * `hasComponent`, never a `node.type` branch.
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

  return controls;
}
