import {
  projectAutoLayoutSpacingControls,
  projectScopeSelectionHandleControls,
  projectConnectorEndpointControls,
  projectCornerRadiusControls,
  projectResolvedCornerRadiusControls,
  projectPathVertexControls,
  projectSelectionHandleControls,
  type AccessibleContextualControl,
} from '@repo/renderer/accessibility';
import { hasComponent } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { SELECTION_HANDLE_SIZE } from '@repo/renderer/config';
import type { AccessibilityStateProvider } from './CanvasAccessibilityController';
import {
  hoveredNodeId,
  isLinearSegmentNode,
  projectSelectedTargets,
  selectionHasInstanceLayers,
  selectedNodeIds,
} from '@repo/renderer/selection';

/**
 * Project the visible on-canvas CONTROLS into a flat list of screen-space
 * accessible controls: the selection's resize + rotation handles, every selected
 * node's connector endpoints + corner-radius handles, plus the path-vertex /
 * bezier-handle controls of the node currently in path-edit mode.
 *
 * Resize + rotation handles follow the renderer's selection-box model: a SINGLE
 * selection projects per-node handles; a MULTI selection projects ONE set per
 * TRANSFORM SCOPE — the same boxes the canvas draws — each owned by an indexed
 * synthetic `Selection` owner. Connector endpoints, corner-radius handles, and
 * path controls stay PER-node.
 *
 * Handle size is read from the renderer's `SELECTION_HANDLE_SIZE` so the
 * accessibility boxes match the rendered handles exactly (no drift). Per-type
 * controls are gated via `hasComponent` (`points` → connector endpoints,
 * `cornerRadius` → the four corner-radius handles), never a `node.type` branch. The
 * corner-radius handles are additionally gated to a SINGLE selection, mirroring
 * render-core's `collectCornerHandlesChrome` (`selectedIds.size === 1`); their
 * on-screen size threshold is enforced inside the projector. Path controls are
 * gated purely on `getEditingPathId()` (the same signal the renderer's
 * `PathEditRenderer` uses), so they appear exactly when the path-edit overlay is
 * drawn.
 */
export function projectContextualControls(
  provider: AccessibilityStateProvider,
  graph: SceneGraphLike = provider.getGraph(),
): AccessibleContextualControl[] {
  const viewport = provider.getViewport();
  const selection = provider.getSelection();
  const selectedIds = new Set(selectedNodeIds(selection));
  const editingNodeId = provider.getEditingState().nodeId;
  const hoveredId = hoveredNodeId(selection);
  const projection = selectionHasInstanceLayers(selection)
    ? projectSelectedTargets(selection, {
        pageId: provider.getActivePageId(),
        graph,
        components: provider.getComponentIndex(),
      })
    : null;
  const resolvedTargets = projection?.resolvedInstances ?? [];
  const targetContexts = projection?.contexts.length
    ? projection.contexts
    : undefined;

  const controls: AccessibleContextualControl[] = [];

  if (selection.targets.size === 1) {
    const resolved = resolvedTargets[0];
    if (resolved?.target.kind === 'instance-layer') {
      controls.push(
        ...projectResolvedCornerRadiusControls(
          resolved,
          viewport,
          SELECTION_HANDLE_SIZE,
        ),
      );
    }
  }

  // Resize + rotation boxes: per-node for a single selection, one set per
  // transform scope for a multi-selection (mirrors the renderer's drawing).
  if (
    selection.targets.size > 1 &&
    selectedIds.size > 0 &&
    provider.isMultiSelectionBoxVisible?.() !== false
  ) {
    controls.push(
      ...projectScopeSelectionHandleControls(
        graph,
        selectedIds,
        viewport,
        SELECTION_HANDLE_SIZE,
        targetContexts,
      ),
    );
  }

  for (const id of selectedIds) {
    const node = graph.getNode(id);
    if (!node) continue;

    if (selection.targets.size === 1) {
      controls.push(
        ...projectSelectionHandleControls(
          graph,
          id,
          viewport,
          SELECTION_HANDLE_SIZE,
          {
            isSelected: true,
            isHovered: hoveredId === id,
            isEditing: editingNodeId === id,
          },
          targetContexts,
        ),
      );
    }
    // A single straight segment's selection already owns its two endpoint
    // handles. Polylines and multi-selections still expose per-node points.
    if (
      hasComponent(node, 'points') &&
      !(selection.targets.size === 1 && isLinearSegmentNode(node))
    ) {
      controls.push(
        ...projectConnectorEndpointControls(
          graph,
          id,
          viewport,
          SELECTION_HANDLE_SIZE,
        ),
      );
    }
    // Corner-radius handles are single-selection only (matches the collector's
    // `selectedIds.size === 1` gate); the ≥on-screen-size gate lives in the projector.
    if (selection.targets.size === 1 && hasComponent(node, 'cornerRadius')) {
      controls.push(
        ...projectCornerRadiusControls(
          graph,
          id,
          viewport,
          SELECTION_HANDLE_SIZE,
        ),
      );
    }
  }

  // The selected Auto Layout frame's editable padding and gap knobs, from the
  // same state the canvas chrome paints and hit-tests them with.
  controls.push(
    ...projectAutoLayoutSpacingControls({
      getGraph: () => graph,
      getSelection: () => provider.getSelection(),
      getActiveTool: () => provider.getActiveTool(),
      getEditingPathId: () => provider.getEditingPathId(),
      getEditingState: () => provider.getEditingState(),
      getActivePageId: () => provider.getActivePageId(),
      getComponentIndex: () => provider.getComponentIndex(),
      getViewport: () => provider.getViewport(),
    }),
  );

  // Path-edit mode exposes the editing path node's vertex + bezier-handle
  // controls. The engine helper no-ops for a non-path / absent node, so an
  // unconditional call is safe.
  const editingPathId = provider.getEditingPathId();
  if (editingPathId) {
    controls.push(
      ...projectPathVertexControls(
        graph,
        editingPathId,
        viewport,
        SELECTION_HANDLE_SIZE,
      ),
    );
  }

  return controls;
}
