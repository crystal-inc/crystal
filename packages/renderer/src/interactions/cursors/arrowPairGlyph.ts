/**
 * THE RESIZE CURSOR ITSELF — two triangles, drawn at whatever angle they are asked for.
 *
 * The platform offers four resize cursors: `ns`, `nesw`, `ew`, `nwse`, at 0°, 45°,
 * 90° and 135°. A selection can sit at any angle, so a cursor chosen from that
 * vocabulary is wrong by up to 22.5° and, worse, contradicts the handles drawn
 * underneath it. This module draws the arrow instead, so the angle is exact.
 *
 * WHAT IT DRAWS is the macOS resize pair, and the proportions are MEASURED rather
 * than eyeballed. `resizeeastwest` in HIServices.framework is a vector PDF with a
 * 24 × 18 pt MediaBox; rendered and sampled along its centre scanline, the ink runs
 * x 3.15..8.92 and 15.07..20.77 about a hotspot at x 12, and y 6.07..11.85 about a
 * hotspot at y 9. That is the whole shape: two solid triangles facing away from
 * each other across a gap, with no shaft and no bar between them.
 *
 * The bar belongs to a different cursor. `col-resize` maps to `resizeleftright`,
 * which adds one — it means "column divider", and a handle on a turned box divides
 * nothing, so it is deliberately absent here.
 *
 * NO HALO AND NO SHADOW, both deliberate. Apple draws a ~1.12 pt white outline and
 * asks the window server for a shadow (blur 2, 1 pt down, black at 45%). We draw
 * neither: the shadow cannot be had at all — the window server draws it for system
 * cursors and not for a CSS one, so ours would be baked into the image where it
 * cannot respond to anything — and the halo was dropped for simplicity. The cost
 * is bounded and worth knowing: this cursor only appears over a resize handle, and
 * those are white 8 px squares, so the middle of the glyph always has white under
 * it. The tips reach 8.8 px from the hotspot and hang off the handle onto whatever
 * is behind, which is where it can be lost against dark artwork. Reinstating the
 * outline is one constant (see `HALO_PT`, currently 0).
 *
 * NOT GUARDED BY THE CANONICAL-TRANSFORM RULE, and the guard's own comment says
 * why: files that measure "angles of an input, not of a node's basis" are absent
 * on purpose. This rotates a drawing, in its own 24-unit box, and touches no node
 * transform — the same category as a gradient axis or a star's vertices.
 */

/**
 * The cursor's declared size in CSS pixels, and the hotspot at its centre.
 *
 * 24 matches the width of the system artwork, so the arrow lands the same size as
 * every other cursor on the machine. The box is SQUARE where Apple's is 24 × 18,
 * because theirs never turns and ours does: the glyph reaches 8.8 from the centre
 * in every direction once it can be rotated, which needs 17.6 of height as readily
 * as of width.
 */
export const RESIZE_CURSOR_BOX_PX = 24;

/**
 * How finely the angle is rounded before drawing, in degrees.
 *
 * The drawing itself would take any angle — it is a number in a path — so this
 * buys nothing visually. It buys the CACHE: a data URI is reparsed by the browser
 * every time `style.cursor` receives a new string, and a pointer moving along a
 * handle would otherwise mint one per event. 5° leaves 36 strings covering the
 * half-turn and a residual error of 2.5°, against 22.5° for the platform's four.
 */
export const RESIZE_CURSOR_STEP_DEG = 5;

/** Measured: half the gap, i.e. how far each triangle's base sits from the hotspot. */
const BASE_PT = 3.08;
/** Measured: how far each tip reaches from the hotspot. */
const TIP_PT = 8.8;
/** Measured: half a triangle's base height. */
const HALF_H_PT = 2.89;

/**
 * Ink stroke width. Half of it is the corner radius, so the triangle is authored
 * half a unit small and stroked back out to the measured size — one step that
 * rounds the corners and restores the dimensions together.
 */
const ROUND_PT = 1.0;

/**
 * White outline, per side. Apple measures 1.12 pt along a base and 1.88 past a
 * tip; we draw none. Set this above zero to bring it back — nothing else needs
 * to change, and the box already has room for it.
 */
const HALO_PT = 0;

const INK = '#131417';
const C = RESIZE_CURSOR_BOX_PX / 2;
const INSET = ROUND_PT / 2;

const STEPS = 180 / RESIZE_CURSOR_STEP_DEG;

/** The four platform keywords by 45° octant, as the fallback behind the drawing. */
const KEYWORD_BY_OCTANT = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;

/** An angle folded onto the half turn the double-ended pair is symmetric under. */
function foldDegrees(angleRad: number): number {
  if (!Number.isFinite(angleRad)) return 0;
  const deg = (angleRad * 180) / Math.PI;
  return ((deg % 180) + 180) % 180;
}

/**
 * The platform cursor whose axis lies nearest `angleRad`.
 *
 * Exported because it is also the fallback written after the data URI: if the
 * image cannot be fetched or drawn, the pointer still gets a resize cursor
 * pointing roughly the right way rather than an arrow.
 */
export function resizeCursorKeyword(angleRad: number): string {
  return KEYWORD_BY_OCTANT[Math.round(foldDegrees(angleRad) / 45) % 4]!;
}

/**
 * The two triangles, as SVG path data, already turned by `angleRad`.
 *
 * The rotation is baked into the coordinates rather than carried as a `transform`
 * so the emitted document is self-contained — nothing downstream has to compose a
 * matrix to know where the ink lands, which is also what lets a test read the
 * extents straight out of the string.
 */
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

/** One slot per quantised angle, filled the first time that angle is asked for. */
const cache: (string | undefined)[] = new Array<string | undefined>(STEPS);

/**
 * The complete CSS `cursor` value for a resize axis lying at `angleRad`.
 *
 * Quantised and cached: asking twice for the same angle returns the very same
 * string. That alone saves only the drawing — assigning `style.cursor` reparses
 * whatever it is given, identical string or not — so the saving is only real
 * because `CursorManager` skips an assignment whose value has not changed. The
 * two halves are what make a pointer moving along a handle cost nothing.
 *
 * A non-finite angle is drawn as 0 rather than allowed to reach the path data,
 * where it would produce `NaN` coordinates and a cursor that silently fails to
 * render.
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
