import type { BaseNode } from '../nodes/types';
import { isTextEditable } from '../nodes/typeConfig/accessors';
import type { SceneGraphLike } from './SceneGraphLike';

/**
 * Resolve an editing-state nodeId against the graph. Returns the BaseNode if
 * the id refers to an existing node, or null when nothing is being edited
 * (id is null) or the id is stale (node has been removed).
 *
 * Pure runtime helper — doesn't know or care about node TYPE. Pair with a
 * capability check (e.g. `isTextEditable`) when the caller needs to know
 * "is the editing node of THIS kind?".
 */
export function getEditingNode(
  editingNodeId: string | null,
  graph: SceneGraphLike | null | undefined,
): BaseNode | null {
  if (!editingNodeId || !graph) return null;
  return graph.getNode(editingNodeId) ?? null;
}

/**
 * Composer: "is a text-editable node currently being edited?".
 *
 * Two independent gates, in this order:
 *   1. CAPABILITY — `isTextEditable(node)` reads the engine's typeConfig
 *      (`getEditingConfig(node).textEditable`). Asks the type system.
 *   2. RUNTIME    — `getEditingNode(editingNodeId, graph)` resolves the
 *      active editing-state nodeId to a real node. Asks the editing store.
 *
 * Both must hold. Used by global keyboard handlers (web's useToolShortcuts,
 * renderer's KeyboardHandler) to defer keystrokes to the inline editor.
 *
 * Either primitive is usable on its own:
 *   - `isTextEditable(node)` — for "can I offer 'Edit text' here?" (UI gates,
 *     double-click handlers, action items). No editing-state dependency.
 *   - `getEditingNode(id, graph)` — for "give me the active edit target,
 *     whatever type". No typeConfig dependency.
 */
export function isTextEditingActive(
  editingNodeId: string | null,
  graph: SceneGraphLike | null | undefined,
): boolean {
  return isTextEditable(getEditingNode(editingNodeId, graph));
}
