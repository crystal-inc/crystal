import type { OperationResult } from '@repo/workspace/operations';
import type { ExportSetting } from '@repo/engine/nodes';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

export interface SetExportSettingsInput {
  nodeId: string;
  /** The WHOLE export-settings array — a whole-blob replace, matching the
   *  engine's `exportSettings` data-carrier component write (like `image` /
   *  `points`, NOT a per-entry CRDT collection). Callers merge (add / remove /
   *  update a setting) onto the current array, then hand the full result here. */
  settings: ExportSetting[];
}

/**
 * Internal logic for setExportSettings — pure work, no atomic boundary. Replaces
 * the node's whole `exportSettings` component (`{ settings }`); an EMPTY array
 * removes the component entirely (a node has no export settings until the user
 * adds one — the Q8 "absent by default" contract). Use `setExportSettings`
 * (without underscore) from external callers.
 */
export function _setExportSettings(
  input: SetExportSettingsInput,
): OperationResult {
  const graph = requireGraph();
  const node = graph.getNode(input.nodeId);
  if (!node) {
    return {
      ok: false,
      error: { code: 'no-node', message: `Node ${input.nodeId} not found` },
    };
  }
  if (input.settings.length === 0) {
    graph.removeComponent(input.nodeId, 'exportSettings');
  } else {
    graph.updateComponent(input.nodeId, 'exportSettings', {
      settings: input.settings,
    });
  }
  return { ok: true };
}

/**
 * Canonical export-settings write — sets the whole per-node export-settings list
 * on one node. A component write (not a `@repo/workspace/operations` `Operation`
 * union member); follows the `setLayoutGrids`/`updateComponent`-family pattern.
 * Wrapped in one labeled workspace action so an add/remove/edit is a single undo entry.
 */
export async function setExportSettings(
  input: SetExportSettingsInput,
): Promise<OperationResult> {
  const doc = getCurrentDoc();
  if (!doc) {
    return {
      ok: false,
      error: { code: 'no-doc', message: 'No active workspace document' },
    };
  }
  return runWorkspaceAction(doc, 'Set export settings', () =>
    _setExportSettings(input),
  );
}
