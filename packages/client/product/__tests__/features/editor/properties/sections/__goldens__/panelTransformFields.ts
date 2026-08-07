/**
 * FROZEN REFERENCE VALUES — audit of a reference design tool, 2026-08-06/07.
 *
 * DO NOT EDIT the expectations to make a test go green. A test failing on this
 * data means either our code broke OR the contract changed — and in the second
 * case what is needed is a fresh measurement, not a patched digit.
 *
 * ── WHAT THESE COVER: THE PANEL, NOT THE CANVAS ──────────────────────────────
 * The properties panel and the canvas gesture are DELIBERATELY different verbs
 * and the audit says so in as many words. A rotate DRAG snaps the orientation of
 * the scope whose handle you hold and gives every other scope the same delta; a
 * rotate FIELD writes one absolute value onto every selected element. Neither is
 * an approximation of the other, so the panel does not route through the
 * selection-scope pipeline and the two are not expected to agree.
 *
 * Every field below therefore reduces to the same rule: a panel field writes its
 * value onto each selected element independently, exactly as it READS one
 * (`MIXED` when they disagree, the shared value when they do not).
 */

/**
 * Probe N1 — the X field on a multi-selection, MEASURED (4 captures,
 * 2026-08-06), on the same scene and in the same run as
 * {@link PANEL_WIDTH_PER_ELEMENT}.
 *
 * Two 100×100 rectangles under one frame, at x = 100 and x = 400. The two
 * disagree, so the field reads `Mixed`. Typing `0`:
 *
 *   - gives EACH element x = 0, so the two land exactly on top of one another;
 *   - the reported selection box collapses from 400 × 100 to 100 × 100 and the
 *     field stops reading `Mixed`.
 *
 * IT LOOKS DRASTIC AND IT IS STILL THE MEASUREMENT. Stacking a selection on one
 * coordinate is a real thing to ask for ("put these all at the left margin"),
 * and it is the only rule under which what the field shows and what it writes
 * share a unit — the field READS one element's x, never the box's.
 *
 * THE TWO X VALUES MUST DIFFER for this fixture to be worth anything. Two
 * elements sharing an x cannot tell an absolute per-element write from a
 * translation of the selection box, because the box's left edge IS their common
 * value and both rules then land on the same answer. See
 * `rejectedSelectionBoxTranslate`: it agrees with the measurement on `a` (which
 * sits on the box's edge) and differs by 300 on `b`, so `b` is the element that
 * decides the case.
 */
export const PANEL_X_PER_ELEMENT = {
  members: [
    { id: 'a', x: 100, y: 100, width: 100, height: 100 },
    { id: 'b', x: 400, y: 100, width: 100, height: 100 },
  ],
  typedX: 0,
  expected: [
    { id: 'a', x: 0, y: 100 },
    { id: 'b', x: 0, y: 100 },
  ],
  /** Reported by the tool after the write: the two elements coincide. */
  selectionBoxWidth: 100,
  /**
   * The answer the REPLACED implementation gave: it read the typed number as the
   * selection BOX's left edge and moved every element by that one delta, so the
   * two stayed 300 apart. It agrees on `a` and only `b` separates the rules.
   */
  rejectedSelectionBoxTranslate: [
    { id: 'a', x: 0 },
    { id: 'b', x: 300 },
  ],
} as const;

/**
 * The Y field, by the same rule as {@link PANEL_X_PER_ELEMENT}. N1 measured the
 * X field; Y shares the rule and shared the defect, and the two setters are
 * separate code paths, so it is pinned separately. The geometry is OURS — the
 * transpose of N1's, so the same "the two values must differ" argument holds on
 * the other axis.
 */
export const PANEL_Y_PER_ELEMENT = {
  members: [
    { id: 'a', x: 100, y: 100, width: 100, height: 100 },
    { id: 'b', x: 100, y: 400, width: 100, height: 100 },
  ],
  typedY: 0,
  expected: [
    { id: 'a', x: 100, y: 0 },
    { id: 'b', x: 100, y: 0 },
  ],
  selectionBoxHeight: 100,
  rejectedSelectionBoxTranslate: [
    { id: 'a', y: 0 },
    { id: 'b', y: 300 },
  ],
} as const;

/**
 * Probe N1 — the WIDTH field on a multi-selection, MEASURED (4 captures,
 * 2026-08-06), with an arithmetic cross-check on the reported selection box and
 * on the reported gap.
 *
 * Two 100×100 rectangles under one frame, at x = 100 and x = 400. The panel
 * displays `W 100` (the shared per-element width, NOT the 400-wide selection
 * box). Typing `200`:
 *
 *   - gives EACH element a width of 200 — `[100, 300]` and `[400, 600]`;
 *   - leaves both origins where they were;
 *   - so the reported selection box grows to 500 × 100 and the reported gap
 *     SHRINKS to 100. The gap is not scaled — the box grew by the width
 *     difference alone.
 *
 * The probe was run because the reading and the writing of this field were in
 * different units: the panel showed one element's width and the write scaled the
 * SELECTION BOX to the typed number. A user seeing `100` and typing `200` got
 * 50 — a defect on its own terms, before any question of parity.
 */
export const PANEL_WIDTH_PER_ELEMENT = {
  members: [
    { id: 'a', x: 100, y: 100, width: 100, height: 100 },
    { id: 'b', x: 400, y: 100, width: 100, height: 100 },
  ],
  /** What the field displays BEFORE the edit: one element's width, not the box. */
  displayedWidth: 100,
  typedWidth: 200,
  expected: [
    { id: 'a', x: 100, width: 200 },
    { id: 'b', x: 400, width: 200 },
  ],
  /** Reported by the tool after the write; derived here as `600 − 100`. */
  selectionBoxWidth: 500,
  /** Reported by the tool after the write; derived here as `400 − 300`. */
  gapAfter: 100,
  /**
   * The answer the REPLACED implementation gave, kept so the fixture can name
   * what it rules out: it read the typed number as the selection box's width, so
   * a 400-wide box scaled by 0.5 and both elements SHRANK to 50.
   */
  rejectedSelectionBoxScale: [
    { id: 'a', x: 100, width: 50 },
    { id: 'b', x: 250, width: 50 },
  ],
} as const;

/**
 * Probe R4 — the ROTATION field on a multi-selection. Reported in prose, with no
 * numbers: typing a value sets THE SAME ABSOLUTE VALUE on every selected
 * element. Probe R3c independently rules out the same absolute-per-element rule
 * for the DRAG (it measured 30 and 29, not 30 and 30), which is what makes the
 * two verbs distinguishable at all.
 *
 * The geometry below is OURS, not the tool's — R4 froze the rule, not a
 * fixture. It is chosen to defeat the two ways a wrong implementation passes:
 *
 *   - the two rotations DIFFER, so a rigid rotation of the selection (which adds
 *     one delta to every element) cannot land both on the typed value;
 *   - the two centres sit far from the selection box's centre and at DIFFERENT
 *     distances from it, so a rigid rotation must visibly move both, and no
 *     symmetry can put a moved element back where it started.
 *
 * `rejectedRigidBase` is the base angle the replaced implementation used: the
 * rotation of whichever element came FIRST in the selection, which is why its
 * answer also depended on the order the user clicked.
 */
export const PANEL_ROTATION_PER_ELEMENT = {
  members: [
    { id: 'a', x: 0, y: 0, width: 100, height: 100, rotation: 10 },
    { id: 'b', x: 300, y: 200, width: 40, height: 200, rotation: 80 },
  ],
  typedRotation: 45,
  expected: [
    { id: 'a', x: 0, y: 0, rotation: 45 },
    { id: 'b', x: 300, y: 200, rotation: 45 },
  ],
  rejectedRigidBase: 10,
} as const;

/**
 * The HEIGHT field, by the same rule as {@link PANEL_WIDTH_PER_ELEMENT}. The
 * audit measured the width field; height shares the rule and shared the defect,
 * and the two setters are separate code paths, so it is pinned separately.
 */
export const PANEL_HEIGHT_PER_ELEMENT = {
  members: [
    { id: 'a', x: 0, y: 0, width: 100, height: 100 },
    { id: 'b', x: 0, y: 300, width: 100, height: 100 },
  ],
  typedHeight: 250,
  expected: [
    { id: 'a', y: 0, height: 250 },
    { id: 'b', y: 300, height: 250 },
  ],
  /** The selection box scaled to 250 tall would have halved both elements. */
  rejectedSelectionBoxScale: [
    { id: 'a', y: 0, height: 63 },
    { id: 'b', y: 188, height: 63 },
  ],
} as const;
