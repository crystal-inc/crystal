/**
 * Harness-side registry of the canonical E2E editor fixtures.
 *
 * Maps each `E2EFixtureId` to the accessible name of its launcher button, so
 * `app.openFixture(id)` can click the button by accessible label and then wait
 * for accessibility readiness. The action phase never touches a fixture API —
 * the launcher only SELECTS a fixture; the app then runs normally.
 *
 * BOUNDARY NOTE: product `apps/` and `e2e/` must not import each other's
 * runtime, so this union + label map is a deliberate MIRROR of
 * `packages/client/product/src/features/e2e-fixtures/fixtureCatalog.ts`. The two must stay in
 * lockstep by hand; the product-side determinism/uniqueness suite owns the
 * catalog's correctness, and this file owns the harness view of the same
 * fixtures.
 */

export type E2EFixtureId =
  | "empty-canvas"
  | "single-rectangle"
  | "all-node-types"
  | "nested-rotated-clipped"
  | "overlapping-shapes"
  | "text-editing"
  | "selection-and-handles"
  | "path-and-gradient-editing"
  | "components-and-instances"
  | "auto-layout-and-constraints"
  | "persistence-and-export"
  | "renderer-canonical-effects"
  | "renderer-canonical-text-images";

/** Accessible name of each fixture's launcher button (verbatim catalog label). */
export const FIXTURE_LABELS = Object.freeze({
  "empty-canvas": "Open E2E fixture: empty canvas",
  "single-rectangle": "Open E2E fixture: single rectangle",
  "all-node-types": "Open E2E fixture: all node types",
  "nested-rotated-clipped": "Open E2E fixture: nested rotated clipped",
  "overlapping-shapes": "Open E2E fixture: overlapping shapes",
  "text-editing": "Open E2E fixture: text editing",
  "selection-and-handles": "Open E2E fixture: selection and handles",
  "path-and-gradient-editing": "Open E2E fixture: path and gradient editing",
  "components-and-instances": "Open E2E fixture: components and instances",
  "auto-layout-and-constraints":
    "Open E2E fixture: auto layout and constraints",
  "persistence-and-export": "Open E2E fixture: persistence and export",
  "renderer-canonical-effects": "Open E2E fixture: renderer canonical effects",
  "renderer-canonical-text-images":
    "Open E2E fixture: renderer canonical text images",
} satisfies Record<E2EFixtureId, string>);

/** The launcher button accessible name for a fixture id. */
export function fixtureLabel(id: E2EFixtureId): string {
  return FIXTURE_LABELS[id];
}
