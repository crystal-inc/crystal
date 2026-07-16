import assert from "node:assert/strict";
import test from "node:test";

import type {
  Point,
  Rect,
  RelativePoint,
} from "../../harness/core/input.js";
import type { CanvasHarness } from "../../harness/editor/canvas.js";
import type { EditorHarness } from "../../harness/editor/editor.js";
import type { EditorHandle } from "../../harness/editor/handles.js";
import type { EditorNode } from "../../harness/editor/node.js";
import type { PropertyControl } from "../../harness/editor/properties.js";

type AssertTrue<Value extends true> = Value;
type Exact<Actual, Expected> =
  (<Value>() => Value extends Actual ? 1 : 2) extends <
    Value,
  >() => Value extends Expected ? 1 : 2
    ? true
    : false;

// The public editor surface is EXACTLY these composable primitives — no more.
type EditorKeys = AssertTrue<
  Exact<
    keyof EditorHarness,
    | "canvas"
    | "node"
    | "handle"
    | "property"
    | "selectedNames"
    | "position"
    | "waitForPosition"
  >
>;
type CanvasSurface = AssertTrue<Exact<EditorHarness["canvas"], CanvasHarness>>;
type NodeReturn = AssertTrue<
  Exact<ReturnType<EditorHarness["node"]>, Promise<EditorNode>>
>;
type HandleReturn = AssertTrue<
  Exact<ReturnType<EditorHarness["handle"]>, Promise<EditorHandle>>
>;
type PropertyReturn = AssertTrue<
  Exact<ReturnType<EditorHarness["property"]>, Promise<PropertyControl>>
>;
type SelectedReturn = AssertTrue<
  Exact<ReturnType<EditorHarness["selectedNames"]>, Promise<readonly string[]>>
>;
type PositionReturn = AssertTrue<
  Exact<ReturnType<EditorHarness["position"]>, Promise<Point>>
>;
type WaitReturn = AssertTrue<
  Exact<ReturnType<EditorHarness["waitForPosition"]>, Promise<void>>
>;

// The named node exposes exactly the four black-box pointer verbs + bounds.
type NodeKeys = AssertTrue<
  Exact<
    keyof EditorNode,
    "bounds" | "click" | "doubleClick" | "rightClick" | "dragBy"
  >
>;
type NodeBounds = AssertTrue<
  Exact<EditorNode["bounds"], () => Promise<Rect>>
>;
type NodeClick = AssertTrue<
  Exact<EditorNode["click"], (point?: RelativePoint) => Promise<void>>
>;
type NodeDoubleClick = AssertTrue<
  Exact<EditorNode["doubleClick"], (point?: RelativePoint) => Promise<void>>
>;
type NodeRightClick = AssertTrue<
  Exact<EditorNode["rightClick"], (point?: RelativePoint) => Promise<void>>
>;
type NodeDrag = AssertTrue<
  Exact<EditorNode["dragBy"], (delta: Point) => Promise<void>>
>;

const PUBLIC_SURFACE_PROOF: readonly [
  EditorKeys,
  CanvasSurface,
  NodeReturn,
  HandleReturn,
  PropertyReturn,
  SelectedReturn,
  PositionReturn,
  WaitReturn,
  NodeKeys,
  NodeBounds,
  NodeClick,
  NodeDoubleClick,
  NodeRightClick,
  NodeDrag,
] = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];

/**
 * Every access below MUST be a compile error swallowed by `@ts-expect-error`. If
 * any product-command escape hatch or coordinate-first/id-first locator is ever
 * added to the public surface, its error disappears, the directive becomes unused,
 * and `pnpm e2e:check-types` FAILS. The function is never invoked (its body is
 * type-checked, never run), so `tsx --test` executes nothing here.
 */
function _rejectsBackdoors(editor: EditorHarness): void {
  // @ts-expect-error moveNode is a product command, never a black-box primitive
  editor.moveNode;
  // @ts-expect-error selectNode is a product command, never a black-box primitive
  editor.selectNode;
  // @ts-expect-error nodeById is an internal-id locator, forbidden
  editor.nodeById;
  // @ts-expect-error within is a scoped-locator escape hatch, forbidden
  editor.within;
  // @ts-expect-error findByCoordinates is a coordinate-first locator, forbidden
  editor.findByCoordinates;
  // @ts-expect-error command is a generic product-command adapter, forbidden
  editor.command;
  // @ts-expect-error dispatch is a generic product-command adapter, forbidden
  editor.dispatch;
}

test("public editor API exposes only composable primitives and rejects backdoors", () => {
  assert.deepEqual(PUBLIC_SURFACE_PROOF, [
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  ]);
  assert.equal(typeof _rejectsBackdoors, "function");
});
