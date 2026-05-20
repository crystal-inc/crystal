import type { SceneGraphLike } from './SceneGraphLike';
import { getEditingConfig } from '../nodes/typeConfig/accessors';

/**
 * Predicate used by global keyboard handlers to decide whether to skip
 * canvas-level shortcuts and let an active inline editor (today: PM text)
 * handle the keystroke natively.
 *
 * The check resolves `editingNodeId` against the graph and reads
 * `getEditingConfig(node).textEditable` — the same canonical accessor
 * `CreationHandler` and `SelectionHandler` use to gate text-edit behaviour.
 *
 * Call sites:
 *   - apps/web `useToolShortcuts` (single-letter tool keys T/F/R/S/…)
 *   - renderer `KeyboardHandler` (Enter / Delete / Mod-combos)
 *
 * Both bail out via this predicate so a user typing into a text node never
 * accidentally fires a tool switch, a node-level paste, a node-level
 * delete, or any other scene-graph action that conflicts with PM's own
 * handling of the same keystroke.
 */
export function isTextEditingActive(
  editingNodeId: string | null,
  graph: SceneGraphLike | null | undefined,
): boolean {
  if (!editingNodeId || !graph) return false;
  const node = graph.getNode(editingNodeId);
  return !!node && getEditingConfig(node).textEditable;
}
