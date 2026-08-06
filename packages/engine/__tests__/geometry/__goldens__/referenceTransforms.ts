/**
 * FROZEN REFERENCE VALUES — audit of a reference design tool, 2026-08-06.
 *
 * DO NOT EDIT the expectations to make a test go green. A test failing on this
 * data means either our code broke OR the contract changed — and in the second
 * case what is needed is a fresh measurement in the reference tool, not a
 * patched digit in this file.
 *
 * The data is deliberately separated from the assertions: changing an
 * expectation must show up as a visible, isolated diff in this file rather than
 * as a corrected number in the middle of a test.
 */

/**
 * Sample S1: two 100×100 squares (one unrotated, one rotated by 45°) selected
 * together and stretched by a side handle. The reference tool applied a pure
 * axis-aligned scale in page space, which for the rotated element produced a
 * RHOMBUS — a shape that requires skew.
 *
 * Measured matrix of the rotated element (unit columns, not perpendicular):
 *   matrix(0.90143  -0.432924   0.90143  0.432924   581.534  70.7107)
 */
export const REFERENCE_SHEAR_45 = {
  /** Horizontal scale factor of the selection: 876 / 420.71 */
  scaleX: 2.08221,
  /** Matrix columns after the transform (X axis, Y axis). */
  axisX: { x: 0.90143, y: -0.432924 },
  axisY: { x: 0.90143, y: 0.432924 },
  /** Length of both columns — the tool folded it into width/height. */
  sideLength: 163.333,
  /** Angle between the axes in degrees: arccos(0.625153). */
  angleBetweenAxesDeg: 51.29,
  /** Angle of the first axis: atan2(-0.432924, 0.90143). */
  rotationDeg: -25.65,
  /** 90 - angleBetweenAxes */
  skewDeg: 38.71,
} as const;

/**
 * Sample R1 run 1: two 100×100 squares under a shared parent, selection rotated
 * by 30°. The elements rotate as a RIGID BODY around the centre of the shared
 * bounding box.
 *
 * Note: the reference tool reports X/Y as the top-left corner of the rotated
 * node's AABB, not as a transformed corner — which is why the centres here are
 * computed rather than read off directly.
 */
export const REFERENCE_RIGID_ROTATE = {
  input: [
    { x: 100, y: 100, width: 100, height: 100, rotation: 0 },
    { x: 400, y: 100, width: 100, height: 100, rotation: 0 },
  ],
  deltaDeg: 30,
  expectedCenters: [
    { x: 170.1, y: 225 },
    { x: 429.9, y: 75 },
  ],
  expectedBounds: { width: 396.4, height: 286.6 },
} as const;
