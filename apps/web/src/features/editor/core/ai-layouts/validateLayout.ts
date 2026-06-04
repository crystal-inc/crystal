export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LayoutErrorKind = 'missing' | 'extra' | 'out-of-bounds';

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
 * Deterministic Layer-0 check on a resolved layout (frame-local boxes):
 * id-set integrity (every expected id present exactly once, no extras)
 * + out-of-bounds (a box escapes [0,frameW]×[0,frameH], over ALL boxes).
 *
 * No overlap check: the Yoga flex resolver never overlaps siblings by
 * construction, so a former "overlap" defense was load-bearing only for the old
 * free-positioning escape-hatch, which is gone.
 *
 * Clip detection is deferred (out of scope): the resolver's text re-measure already
 * sizes text to content, and generic clip detection is YAGNI.
 */
export function validateLayout(
  bounds: ReadonlyMap<string, LayoutBox>,
  expectedIds: ReadonlySet<string>,
  frameW: number,
  frameH: number,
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

  return { ok: errors.length === 0, errors };
}
