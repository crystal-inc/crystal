import type { SceneGraphLike } from '@repo/engine/scene';
import { hasComponent } from '@repo/engine/nodes';

/** Which dimension of "sameness" to match against the focused node. */
export type SameCriterion = 'fill' | 'stroke' | 'type';

/**
 * Returns the ids of every node whose `criterion` matches the focused node's.
 *
 * - `type` — every node sharing `focus.type`.
 * - `fill` — every node whose primary fill (first entry) structurally equals
 *   the focused node's primary fill. When the focused node has no fills, the
 *   match falls back to "just itself" (selecting nodes with no fill is rarely
 *   what the user means by Select all with same fill).
 * - `stroke` — same shape as `fill`, on the strokes collection.
 *
 * Returns `[]` when `focusedId` doesn't exist in the graph. Pure read-only
 * helper — no graph mutation.
 */
export function findNodesWithSame(
  graph: SceneGraphLike,
  focusedId: string,
  criterion: SameCriterion,
): readonly string[] {
  const focus = graph.getNode(focusedId);
  if (!focus) return [];
  const all = graph.getAllNodes();

  if (criterion === 'type') {
    return [...all.values()].filter((n) => n.type === focus.type).map((n) => n.id);
  }

  if (criterion === 'fill') {
    if (!hasComponent(focus, 'fills') || focus.components.fills.fills.length === 0) {
      return [focusedId];
    }
    const target = focus.components.fills.fills[0];
    return [...all.values()]
      .filter(
        (n) =>
          hasComponent(n, 'fills') &&
          n.components.fills.fills[0] != null &&
          deepEq(n.components.fills.fills[0], target),
      )
      .map((n) => n.id);
  }

  if (criterion === 'stroke') {
    if (!hasComponent(focus, 'strokes') || focus.components.strokes.strokes.length === 0) {
      return [focusedId];
    }
    const target = focus.components.strokes.strokes[0];
    return [...all.values()]
      .filter(
        (n) =>
          hasComponent(n, 'strokes') &&
          n.components.strokes.strokes[0] != null &&
          deepEq(n.components.strokes.strokes[0], target),
      )
      .map((n) => n.id);
  }

  return [];
}

/** JSON-based structural equality. Sufficient for v1: fills/strokes only
 *  contain Paint + primitives (no functions, dates, or undefined-vs-missing
 *  distinctions that JSON would lose). */
function deepEq(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
