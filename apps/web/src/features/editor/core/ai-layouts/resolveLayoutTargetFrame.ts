import { getParentingConfig } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';

/**
 * From the user-selected frame, descend through single-child wrapper frames to
 * the first frame that actually has ≥2 children to rearrange.
 *
 * Real-site imports (and any deeply-nested design) bury the meaningful content
 * under a chain of single-child wrapper frames — so selecting the page yields
 * ONE atom and the experiment proposes nothing. This walks that chain: while the
 * current frame has exactly ONE child that is itself a container holding its own
 * children, step into it; stop at the first frame with ≥2 children (the natural
 * content level), or when the lone child can't hold children / is empty.
 *
 * A no-op (returns `frameId`) when the selected frame already has 0 or ≥2
 * children, so the common case — a frame the user deliberately built — is
 * unaffected. The depth cap is a runaway guard for pathological chains.
 */
export function resolveLayoutTargetFrame(graph: SceneGraph, frameId: string): string {
  let current = frameId;
  for (let depth = 0; depth < 32; depth++) {
    const childIds = graph.getChildIds(current);
    if (childIds.length !== 1) return current; // 0 or ≥2 → rearrange here (or nothing to do)
    const child = graph.getNode(childIds[0]!);
    if (!child || !getParentingConfig(child).acceptsChildren) return current; // lone child is a leaf
    if (graph.getChildIds(child.id).length === 0) return current; // lone container is empty
    current = child.id; // single wrapper around real content → step in
  }
  return current;
}
