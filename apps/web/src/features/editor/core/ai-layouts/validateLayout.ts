export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LayoutErrorKind = 'missing' | 'extra' | 'out-of-bounds' | 'overlap';

export interface LayoutError {
  kind: LayoutErrorKind;
  ids: string[];
  detail?: string;
}

export interface LayoutValidation {
  ok: boolean;
  errors: LayoutError[];
}

/** Sub-pixel slack so rounding from the flex pass doesn't trip the bounds check. */
const EPS = 0.5;

/**
 * Deterministic Layer-0 check on a resolved layout (frame-local boxes).
 * id-set integrity (every expected id present exactly once, no extras)
 * + out-of-bounds (a box escapes [0,frameW]×[0,frameH], over ALL boxes —
 * `free` children are not exempt) + unintended overlap.
 *
 * Overlap is impossible for pure flow layouts (the resolver guarantees it), so
 * an overlap between two flow boxes is a resolver bug — flagged as defense-in-depth.
 * Phase 2's `free` escape-hatch positions children by percentage and MAY overlap
 * intentionally (a badge over a card, layered art), so a pair is only flagged when
 * NEITHER id is free-positioned.
 *
 * Clip detection is deferred (out of scope): the resolver's text re-measure already
 * sizes text to content, and generic clip detection is YAGNI.
 */
export function validateLayout(
  bounds: ReadonlyMap<string, LayoutBox>,
  expectedIds: ReadonlySet<string>,
  frameW: number,
  frameH: number,
  freeIds: ReadonlySet<string> = new Set(), // ids positioned inside a `free` container — may overlap intentionally
): LayoutValidation {
  const errors: LayoutError[] = [];

  const missing = [...expectedIds].filter((id) => !bounds.has(id));
  if (missing.length > 0) {
    errors.push({ kind: 'missing', ids: missing });
  }

  const extra = [...bounds.keys()].filter((id) => !expectedIds.has(id));
  if (extra.length > 0) {
    errors.push({ kind: 'extra', ids: extra });
  }

  const outOfBounds: string[] = [];
  for (const [id, b] of bounds) {
    if (b.x < -EPS || b.y < -EPS || b.x + b.width > frameW + EPS || b.y + b.height > frameH + EPS) {
      outOfBounds.push(id);
    }
  }
  if (outOfBounds.length > 0) {
    errors.push({ kind: 'out-of-bounds', ids: outOfBounds });
  }

  const entries = [...bounds.entries()];
  const overlapping = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const [idA, a] = entries[i];
    for (let j = i + 1; j < entries.length; j++) {
      const [idB, b] = entries[j];
      // Free-involved overlap is intentional — skip the pair entirely.
      if (freeIds.has(idA) || freeIds.has(idB)) continue;
      // Positive-area intersection (EPS slack so edge-touching is NOT overlap).
      const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (overlapX > EPS && overlapY > EPS) {
        overlapping.add(idA);
        overlapping.add(idB);
      }
    }
  }
  if (overlapping.size > 0) {
    errors.push({ kind: 'overlap', ids: [...overlapping] });
  }

  return { ok: errors.length === 0, errors };
}
