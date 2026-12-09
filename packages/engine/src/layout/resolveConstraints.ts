import type {
  ConstraintsComponent,
  ConstraintValue,
  TransformComponent,
} from '../nodes/types';
import { assertNever } from '../utils/assert';

/** One child's LOCAL (parent-relative) transform + its constraints. */
export interface ConstraintChildInput {
  id: string;
  transform: Pick<TransformComponent, 'x' | 'y' | 'width' | 'height'>;
  constraints: ConstraintsComponent;
}

/** A LOCAL transform patch — only the axes/keys that actually change are present. */
export interface ConstraintPatch {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/**
 * Resolve ONE axis. `old0`/`new0` are the frame's old/new inner extent on that
 * axis; `pos`/`size` are the child's LOCAL position/size on that axis. Returns
 * only the keys (`pos` and/or `size`) that CHANGE — an unchanged axis yields `{}`
 * so the caller emits an idempotent (empty-when-nothing-moved) patch.
 *
 * `old0 === 0` guard: scale (÷old0) and stretch (distributes over the old extent)
 * would divide by / lean on zero — fall back to `min` (leave the child untouched).
 */
function resolveAxis(
  value: ConstraintValue,
  old0: number,
  new0: number,
  pos: number,
  size: number,
): { pos?: number; size?: number } {
  if (old0 === 0) return {};

  switch (value) {
    case 'min':
      // Left/top margin fixed, right/bottom floats — no change.
      return {};
    case 'max': {
      // Right/bottom margin fixed.
      const rightMargin = old0 - (pos + size);
      const next = new0 - rightMargin - size;
      return next === pos ? {} : { pos: next };
    }
    case 'center': {
      // Offset from the frame center fixed.
      const off = pos + size / 2 - old0 / 2;
      const next = new0 / 2 + off - size / 2;
      return next === pos ? {} : { pos: next };
    }
    case 'stretch': {
      // Both margins fixed, size grows by the frame delta. Clamp ≥ 0.
      const rightMargin = old0 - (pos + size);
      const next = Math.max(0, new0 - pos - rightMargin);
      return next === size ? {} : { size: next };
    }
    case 'scale': {
      // Proportional to the resize ratio on this axis.
      const s = new0 / old0;
      const nextPos = pos * s;
      const nextSize = size * s;
      const out: { pos?: number; size?: number } = {};
      if (nextPos !== pos) out.pos = nextPos;
      if (nextSize !== size) out.size = nextSize;
      return out;
    }
    default:
      // Exhaustive over ConstraintValue; a bogus/undefined value (e.g. from a
      // corrupt CRDT record) throws a clear error here instead of silently
      // returning undefined and crashing the caller on `.pos`.
      return assertNever(value);
  }
}

/**
 * Pure per-axis constraint resolution. Given a frame's OLD and NEW inner size
 * and its children's current LOCAL transforms + constraints, return each child's
 * LOCAL transform patch. Horizontal and vertical resolve independently. Only
 * changed keys are emitted (idempotent-friendly); a child that doesn't move
 * yields no entry. The caller writes the results back to the graph.
 */
export function resolveConstraints(
  oldSize: { width: number; height: number },
  newSize: { width: number; height: number },
  children: readonly ConstraintChildInput[],
): Map<string, ConstraintPatch> {
  const result = new Map<string, ConstraintPatch>();
  for (const child of children) {
    const { x, y, width, height } = child.transform;
    const h = resolveAxis(
      child.constraints.horizontal,
      oldSize.width,
      newSize.width,
      x,
      width,
    );
    const v = resolveAxis(
      child.constraints.vertical,
      oldSize.height,
      newSize.height,
      y,
      height,
    );

    const patch: ConstraintPatch = {};
    if (h.pos !== undefined) patch.x = h.pos;
    if (h.size !== undefined) patch.width = h.size;
    if (v.pos !== undefined) patch.y = v.pos;
    if (v.size !== undefined) patch.height = v.size;

    if (
      patch.x !== undefined ||
      patch.y !== undefined ||
      patch.width !== undefined ||
      patch.height !== undefined
    ) {
      result.set(child.id, patch);
    }
  }
  return result;
}
