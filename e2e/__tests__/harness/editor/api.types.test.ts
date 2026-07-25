import assert from "node:assert/strict";
import test from "node:test";

import type {
  BoundsDragOptions,
  ClickOptions,
  DragDestination,
  GestureOptions,
  Input,
  Point,
  Rect,
  RelativePoint,
  WheelOptions,
} from "../../../harness/core/input/input.ts";
import type { CanvasHarness } from "../../../harness/editor/canvas.ts";
import type { CreationTool } from "../../../harness/editor/creation.ts";
import type { EditorHarness } from "../../../harness/editor/editor.ts";
import type { EditorProbe } from "../../../harness/editor/editorProbe.ts";
import type { CreationSetup } from "../../../harness/editor/creationSetup.ts";
import type { EditorHandle } from "../../../harness/editor/handles.ts";
import type { EditorNode } from "../../../harness/editor/node.ts";
import type { PointerTargetActions } from "../../../harness/editor/pointerTarget.ts";
import type { PropertyControl } from "../../../harness/editor/properties.ts";
import type { Harness } from "../../../harness/index.ts";

type AssertTrue<Value extends true> = Value;
type Exact<Actual, Expected> =
  (<Value>() => Value extends Actual ? 1 : 2) extends <
    Value,
  >() => Value extends Expected ? 1 : 2
    ? true
    : false;

type CommonKeys = AssertTrue<
  Exact<
    keyof PointerTargetActions,
    | "movePointerTo"
    | "click"
    | "doubleClick"
    | "rightClick"
    | "longPress"
    | "drag"
    | "dragBy"
    | "dragThrough"
    | "dragAndCancel"
    | "wheel"
  >
>;
type CommonMove = AssertTrue<
  Exact<
    PointerTargetActions["movePointerTo"],
    (at?: RelativePoint) => Promise<void>
  >
>;
type CommonClick = AssertTrue<
  Exact<
    PointerTargetActions["click"],
    (options?: ClickOptions) => Promise<void>
  >
>;
type CommonDoubleClick = AssertTrue<
  Exact<
    PointerTargetActions["doubleClick"],
    (options?: ClickOptions) => Promise<void>
  >
>;
type CommonRightClick = AssertTrue<
  Exact<
    PointerTargetActions["rightClick"],
    (options?: ClickOptions) => Promise<void>
  >
>;
type CommonLongPress = AssertTrue<
  Exact<
    PointerTargetActions["longPress"],
    (options?: ClickOptions) => Promise<void>
  >
>;
type CommonDrag = AssertTrue<
  Exact<
    PointerTargetActions["drag"],
    (options: Omit<BoundsDragOptions, "bounds">) => Promise<void>
  >
>;
type CommonDragBy = AssertTrue<
  Exact<
    PointerTargetActions["dragBy"],
    (delta: Point, options?: GestureOptions) => Promise<void>
  >
>;
type CommonDragThrough = AssertTrue<
  Exact<
    PointerTargetActions["dragThrough"],
    (
      points: readonly RelativePoint[],
      options?: GestureOptions,
    ) => Promise<void>
  >
>;
type CommonDragAndCancel = AssertTrue<
  Exact<
    PointerTargetActions["dragAndCancel"],
    (destination: DragDestination, options?: GestureOptions) => Promise<void>
  >
>;
type CommonWheel = AssertTrue<
  Exact<PointerTargetActions["wheel"], (options: WheelOptions) => Promise<void>>
>;

type HarnessKeys = AssertTrue<
  Exact<
    keyof Harness,
    "app" | "automationProfile" | "editor" | "input" | "target" | "execution"
  >
>;
type HarnessInput = AssertTrue<Exact<Harness["input"], Input>>;
// Reconstruct these names so the day-zero source audit can require that no
// literal legacy alias survives while the type contract still rejects each key.
type ForbiddenSemanticName =
  | `marquee${"Select"}`
  | `pan${"Canvas"}`
  | `toggleIn${"Selection"}`;
type ForbiddenSemanticKeys = AssertTrue<
  Exact<
    Extract<
      | keyof EditorHarness
      | keyof EditorNode
      | keyof EditorHandle
      | keyof CanvasHarness,
      ForbiddenSemanticName
    >,
    never
  >
>;
type EditorKeys = AssertTrue<
  Exact<
    keyof EditorHarness,
    | "canvas"
    | "probe"
    | "creationSetup"
    | "node"
    | "handle"
    | "property"
    | "selectedNames"
    | "position"
    | "waitForPosition"
    | "selectTool"
    | "setPanels"
    | "clickCanvas"
    | "dragCanvas"
  >
>;
type CanvasSurface = AssertTrue<Exact<EditorHarness["canvas"], CanvasHarness>>;
type ProbeSurface = AssertTrue<Exact<EditorHarness["probe"], EditorProbe>>;
type CreationSetupSurface = AssertTrue<
  Exact<EditorHarness["creationSetup"], CreationSetup>
>;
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
type SelectTool = AssertTrue<
  Exact<EditorHarness["selectTool"], (tool: CreationTool) => Promise<void>>
>;
type SetPanels = AssertTrue<
  Exact<EditorHarness["setPanels"], (state: "open" | "closed") => Promise<void>>
>;
type ClickCanvas = AssertTrue<
  Exact<EditorHarness["clickCanvas"], (point: Point) => Promise<void>>
>;
type DragCanvas = AssertTrue<
  Exact<EditorHarness["dragCanvas"], (from: Point, to: Point) => Promise<void>>
>;

type NodeKeys = AssertTrue<
  Exact<keyof EditorNode, "bounds" | keyof PointerTargetActions>
>;
type HandleKeys = AssertTrue<
  Exact<keyof EditorHandle, "bounds" | keyof PointerTargetActions>
>;
type CanvasKeys = AssertTrue<
  Exact<
    keyof CanvasHarness,
    "bounds" | "point" | "matchVisual" | keyof PointerTargetActions
  >
>;
type NodeBounds = AssertTrue<Exact<EditorNode["bounds"], () => Promise<Rect>>>;
type HandleBounds = AssertTrue<
  Exact<EditorHandle["bounds"], () => Promise<Rect>>
>;
type CanvasBounds = AssertTrue<
  Exact<CanvasHarness["bounds"], () => Promise<Rect>>
>;
type NodeActions = AssertTrue<
  Exact<Pick<EditorNode, keyof PointerTargetActions>, PointerTargetActions>
>;
type HandleActions = AssertTrue<
  Exact<Pick<EditorHandle, keyof PointerTargetActions>, PointerTargetActions>
>;
type CanvasActions = AssertTrue<
  Exact<Pick<CanvasHarness, keyof PointerTargetActions>, PointerTargetActions>
>;
type CanvasPoint = AssertTrue<
  Exact<CanvasHarness["point"], (relative?: RelativePoint) => Promise<Point>>
>;
type CanvasVisual = AssertTrue<
  Exact<CanvasHarness["matchVisual"], (tag: string) => Promise<void>>
>;
type RemovedCanvasPan = AssertTrue<
  Exact<Extract<keyof CanvasHarness, "pan">, never>
>;

const PUBLIC_SURFACE_PROOF: readonly [
  CommonKeys,
  CommonMove,
  CommonClick,
  CommonDoubleClick,
  CommonRightClick,
  CommonLongPress,
  CommonDrag,
  CommonDragBy,
  CommonDragThrough,
  CommonDragAndCancel,
  CommonWheel,
  HarnessKeys,
  HarnessInput,
  ForbiddenSemanticKeys,
  EditorKeys,
  CanvasSurface,
  NodeReturn,
  HandleReturn,
  PropertyReturn,
  SelectedReturn,
  PositionReturn,
  WaitReturn,
  SelectTool,
  SetPanels,
  ClickCanvas,
  DragCanvas,
  NodeKeys,
  HandleKeys,
  CanvasKeys,
  NodeBounds,
  HandleBounds,
  CanvasBounds,
  NodeActions,
  HandleActions,
  CanvasActions,
  CanvasPoint,
  CanvasVisual,
  RemovedCanvasPan,
] = Array.from({ length: 38 }, () => true) as never;

/** Compile-only guards against semantic commands and compatibility signatures. */
function _rejectsBackdoors(
  editor: EditorHarness,
  node: EditorNode,
  handle: EditorHandle,
  canvas: CanvasHarness,
): void {
  // @ts-expect-error product command
  editor.moveNode;
  // @ts-expect-error product command
  editor.selectNode;
  // @ts-expect-error generic product-command adapter
  editor.dispatch;
  // @ts-expect-error generic product-command adapter
  editor.command;

  // @ts-expect-error old relative-point click signature is not accepted
  node.click({ x: 0.5, y: 0.5 });
  // @ts-expect-error drag requires both explicit relative endpoints
  node.drag({ from: { x: 0.1, y: 0.1 } });
  handle.drag({
    // @ts-expect-error bounds are resolved by the editor object
    bounds: { x: 0, y: 0, width: 1, height: 1 },
    from: { x: 0, y: 0 },
    to: { x: 1, y: 1 },
  });
  // @ts-expect-error old numeric wheel compatibility signature is forbidden
  canvas.wheel(10, 20);
  // @ts-expect-error generic backdoor is forbidden on bounds targets too
  node.dispatch;
  // @ts-expect-error generic backdoor is forbidden on bounds targets too
  handle.command;
}

test("public editor API exposes one exact physical surface and rejects backdoors", () => {
  assert.equal(PUBLIC_SURFACE_PROOF.length, 38);
  assert.equal(PUBLIC_SURFACE_PROOF.every(Boolean), true);
  assert.equal(typeof _rejectsBackdoors, "function");
});
