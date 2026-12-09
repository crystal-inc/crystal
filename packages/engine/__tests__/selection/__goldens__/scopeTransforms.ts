/**
 * FROZEN REFERENCE VALUES — audit of a reference design tool, 2026-08-06/07.
 *
 * DO NOT EDIT the expectations to make a test go green. A test failing on this
 * data means either our code broke OR the contract changed — and in the second
 * case what is needed is a fresh measurement, not a patched digit.
 *
 * ── SIGN CONVENTION: READ BEFORE USING `deltaDeg` ────────────────────────────
 * The reference tool rotates POSITIVE COUNTER-CLOCKWISE; our engine rotates
 * positive CLOCKWISE (the Skia convention). The `deltaDeg` values below are
 * ALREADY CONVERTED to our convention — the tool displayed +30, here it is -30.
 * The centres are identical either way, because it is the same visual motion.
 *
 * ── CENTRES, NOT CORNERS ─────────────────────────────────────────────────────
 * The tool reports X/Y as the top-left corner of the rotated node's AABB, not
 * as a transformed corner. The expectations below are therefore expressed as
 * CENTRES, computed from those readings.
 *
 * `ROTATE_TWO_IN_ONE_PARENT` is the same measurement as `REFERENCE_RIGID_ROTATE`
 * in `../../geometry/__goldens__/referenceTransforms.ts`, which keeps the tool's
 * raw sign; a re-measurement has to update both.
 */

/**
 * ── THE SELECTION BOX IS AXIS-ALIGNED, EVEN AT A SHARED ROTATION ─────────────
 * Measured 2026-08-07, after the probes below and after a first implementation
 * had assumed otherwise. Two rectangles in one frame, both rotated 30°,
 * deliberately lopsided (a 100×100 square and a 20×300 bar). Selected together,
 * the tool reports the selection box as **963.62 × 650.11**:
 *
 *   - axis-aligned union of the two turned rectangles: 963.62 × 650.11 — matches
 *     to two decimals on BOTH axes;
 *   - union measured in the shared 30° frame:          986.32 × 300.00 — no.
 *
 * A second capture (45° → 135°) solves the pivot directly at (254.855, 191.355),
 * the centre of the axis-aligned union. That configuration is degenerate — two
 * identical squares put both candidate centres on the same point — so it
 * corroborates rather than decides; the 30° box size is what decides.
 *
 * The source geometry of those two captures was not exported, so there is no
 * reproducible fixture here — only the finding. What it settles is `scopePivot`:
 * the pivot is the centre of the axis-aligned union. The probes below are all at
 * rotation 0, where both candidates coincide, so none of their numbers moves.
 */

/** Probe R1 run 1: two squares under a shared parent, one scope. */
export const ROTATE_TWO_IN_ONE_PARENT = {
  members: [
    { id: 'a', x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    { id: 'b', x: 400, y: 100, width: 100, height: 100, rotation: 0 },
  ],
  /** Centre of the scope's bbox: x from 100 to 500, y from 100 to 200. */
  pivot: { x: 300, y: 150 },
  deltaDeg: -30,
  expectedCenters: [
    { id: 'a', x: 170.1, y: 225 },
    { id: 'b', x: 429.9, y: 75 },
  ],
  expectedRotation: -30,
} as const;

/** Probe R5: two elements in one parent (a single scope) plus one in another. */
export const ROTATE_TWO_SCOPES = {
  scopeA: {
    members: [
      { id: 'c2', x: 22, y: 150, width: 100, height: 100, rotation: 0 },
      { id: 'c', x: 150, y: 150, width: 100, height: 100, rotation: 0 },
    ],
    /** Bbox x from 22 to 250, y from 150 to 250. */
    pivot: { x: 136, y: 200 },
    expectedCenters: [
      { id: 'c2', x: 80.574, y: 232 },
      { id: 'c', x: 191.426, y: 168 },
    ],
  },
  scopeB: {
    members: [
      { id: 'd', x: 150, y: 150, width: 100, height: 100, rotation: 0 },
    ],
    pivot: { x: 200, y: 200 },
    /** A lone element rotates around its own centre — the centre does not move. */
    expectedCenters: [{ id: 'd', x: 200, y: 200 }],
  },
  deltaDeg: -30,
} as const;

/**
 * The anchor rule — probes R3, R1, R3b, R3c.
 * Shift snaps the orientation of the scope WHOSE HANDLE YOU ARE DRAGGING to a
 * multiple of the step; every other scope receives that same delta.
 *
 * `rawDeltaDeg` is the raw cursor motion before snapping; `expectedDeltaDeg` is
 * the result the caller applies to ALL scopes.
 */
export const SNAP_ANCHOR_CASES = [
  { probe: 'R3', anchorOrientation: 7, rawDeltaDeg: 6, expectedDeltaDeg: 8 },
  { probe: 'R1', anchorOrientation: 0, rawDeltaDeg: 28, expectedDeltaDeg: 30 },
  { probe: 'R3b', anchorOrientation: 0, rawDeltaDeg: 13, expectedDeltaDeg: 15 },
  { probe: 'R3c', anchorOrientation: 23, rawDeltaDeg: 5, expectedDeltaDeg: 7 },
] as const;
