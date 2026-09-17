/**
 * The resize cursor: two solid triangles facing away from each other across a
 * gap, drawn at any angle. The platform's four keywords cover 0/45/90/135° only,
 * so a turned selection cannot be served by one — see the renderer README.
 *
 * The proportions are MEASURED off the system artwork, not eyeballed:
 * `resizeeastwest` in HIServices is a vector PDF with a 24 × 18 pt MediaBox, and
 * its centre scanline puts the ink at x 3.15..8.92 and 15.07..20.77 about a
 * hotspot at 12, y 6.07..11.85 about one at 9.
 *
 * NOT GUARDED by the canonical-transform rule: that guard exempts files
 * measuring "angles of an input, not of a node's basis", and this rotates a
 * drawing in its own box, touching no node transform.
 */

/**
 * Cursor size in CSS px, hotspot at its centre. 24 matches the system artwork's
 * width; square rather than Apple's 24 × 18 because ours turns, and the glyph
 * reaches 8.8 from the centre in every direction once it can.
 */
export const RESIZE_CURSOR_BOX_PX = 24;

/**
 * Angle quantisation. Visually free — the drawing takes any angle — but it caps
 * the cache at 36 strings, and without one a pointer moving along a handle mints
 * a fresh data URI per event. Residual error 2.5°, against 22.5° for a keyword.
 */
export const RESIZE_CURSOR_STEP_DEG = 5;

/** Measured: base to hotspot (half the gap), tip to hotspot, half base height. */
const BASE_PT = 3.08;
const TIP_PT = 8.8;
const HALF_H_PT = 2.89;

/**
 * Ink stroke width; half of it is the corner radius. The triangle is authored
 * half a unit small and stroked back out, which rounds the corners and restores
 * the measured size in one step.
 */
const ROUND_PT = 1.0;

/**
 * White outline per side — Apple's is 1.12 pt along a base, 1.88 past a tip. We
 * draw none, deliberately: this cursor only appears over a resize handle, and
 * those are white 8 px squares, so only the tips hang off onto artwork. Raise
 * this above zero to bring it back; nothing else needs to change.
 *
 * Apple's drop shadow is absent for a harder reason — the window server draws it
 * for system cursors and never for a CSS one, so ours would be baked into the
 * image where it responds to nothing.
 */
const HALO_PT = 0;

const INK = '#131417';
const C = RESIZE_CURSOR_BOX_PX / 2;
const INSET = ROUND_PT / 2;
const STEPS = 180 / RESIZE_CURSOR_STEP_DEG;

/** The four platform keywords by 45° octant — the fallback behind the drawing. */
const KEYWORD_BY_OCTANT = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

/** Folded onto the half turn the double-ended pair is symmetric under. */
function foldDegrees(angleRad: number): number {
  if (!Number.isFinite(angleRad)) return 0;
  const deg = (angleRad * 180) / Math.PI;
  return ((deg % 180) + 180) % 180;
}

/** The platform cursor whose axis lies nearest `angleRad`. */
export function resizeCursorKeyword(angleRad: number): string {
  return KEYWORD_BY_OCTANT[Math.round(foldDegrees(angleRad) / 45) % 4]!;
}

/** The two triangles as path data, rotation baked into the coordinates. */
function armPaths(angleRad: number): readonly [string, string] {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const at = (dx: number, dy: number) =>
    `${(C + dx * cos - dy * sin).toFixed(2)} ${(C + dx * sin + dy * cos).toFixed(2)}`;

  const base = BASE_PT + INSET;
  const tip = TIP_PT - INSET;
  const half = HALF_H_PT - INSET;

  // `side` flips the arm across the hotspot; the pair is one shape mirrored.
  const arm = (side: 1 | -1) =>
    `M${at(side * base, -half)} L${at(side * tip, 0)} L${at(side * base, half)} Z`;

  return [arm(1), arm(-1)];
}

function glyphSvg(angleRad: number): string {
  const paint = (fill: string, width: number) =>
    armPaths(angleRad)
      .map(
        (d) =>
          `<path d="${d}" fill="${fill}" stroke="${fill}" stroke-width="${width}" stroke-linejoin="round"/>`,
      )
      .join('');

  const halo = HALO_PT > 0 ? paint('#ffffff', ROUND_PT + HALO_PT * 2) : '';
  const box = RESIZE_CURSOR_BOX_PX;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}" viewBox="0 0 ${box} ${box}">${halo}${paint(INK, ROUND_PT)}</svg>`;
}

const cache: (string | undefined)[] = new Array<string | undefined>(STEPS);

/**
 * The complete CSS `cursor` value for a resize axis at `angleRad`.
 *
 * Cached per quantised angle. That alone saves only the drawing — `style.cursor`
 * reparses whatever it is assigned — so the saving depends on `CursorManager`
 * skipping a write whose value has not changed. A non-finite angle draws as 0
 * rather than reaching the path data as `NaN`.
 */
export function resizeCursorValue(angleRad: number): string {
  const step = Math.round(foldDegrees(angleRad) / RESIZE_CURSOR_STEP_DEG) % STEPS;
  const cached = cache[step];
  if (cached !== undefined) return cached;

  const rad = (step * RESIZE_CURSOR_STEP_DEG * Math.PI) / 180;
  const value =
    `url("data:image/svg+xml,${encodeURIComponent(glyphSvg(rad))}")` +
    ` ${C} ${C}, ${resizeCursorKeyword(rad)}`;
  cache[step] = value;
  return value;
}
