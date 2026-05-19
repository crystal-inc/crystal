import type { InsertNodeInput, OperationResult } from '@repo/workspace/surface';
import type { NodeId } from '@repo/engine/nodes';
import { createNode, DEFAULT_APPEARANCE } from '@repo/engine/nodes';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { maybeAbsorbAfterPlace } from '@repo/engine/operations';

/**
 * Internal logic for insertNode — pure work, no atomic boundary.
 * Use `insertNode` (without underscore) from external callers.
 */
export async function _insertNode(
  input: InsertNodeInput,
): Promise<OperationResult<{ nodeId: NodeId }>> {
  try {
    const scene = useSceneStore.getState();
    // `transform` and `appearance` are the two always-required components on
    // every BaseNode — they need merging-with-defaults rather than raw
    // replacement so a caller-provided partial doesn't leave the node
    // missing required fields.
    //   • transform: forwarded to createNode's 2nd arg, which merges over
    //     DEFAULT_TRANSFORM (previous version forwarded only x/y/width/height,
    //     silently dropping rotation and any other transform field).
    //   • appearance: explicit merge over DEFAULT_APPEARANCE (previous version
    //     skipped it entirely, silently dropping caller-provided opacity /
    //     visible / locked / blendMode).
    // Other (optional) components: full replace — they're either present-and-
    // complete or absent.
    const c = input.node.components;
    const node = createNode(input.node.type, c?.transform);
    if (input.node.name) node.name = input.node.name;
    if (c) {
      if (c.appearance) {
        node.components.appearance = { ...DEFAULT_APPEARANCE, ...c.appearance };
      }
      for (const [key, val] of Object.entries(c)) {
        if (key === 'transform' || key === 'appearance') continue;
        (node.components as unknown as Record<string, unknown>)[key] = val;
      }
    }
    scene.addNode(node, input.parentId ?? undefined, input.index);
    maybeAbsorbAfterPlace(requireGraph(), node.id);
    return { ok: true, data: { nodeId: node.id as NodeId } };
  } catch (e) {
    return {
      ok: false,
      error: { code: 'insert-failed', message: e instanceof Error ? e.message : String(e) },
    };
  }
}

/**
 * Canonical insertNode — explicit typed input, OperationResult envelope.
 * Reads no app state (no coord-based parent finding). For drag/click flows
 * that need coord-based parent finding, use
 * `core/operations/insertNodeAtPoint`.
 */
export async function insertNode(
  input: InsertNodeInput,
): Promise<OperationResult<{ nodeId: NodeId }>> {
  const doc = getCurrentDoc();
  if (!doc) {
    return { ok: false, error: { code: 'no-doc', message: 'No active workspace document' } };
  }
  return doc.atomic('Insert node', () => _insertNode(input));
}
