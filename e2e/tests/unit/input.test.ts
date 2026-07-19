import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import {
  clearActionTrace,
  readActionTrace,
  recordAction,
} from "../../harness/core/actionTrace.js";
import { clickGesture } from "../../harness/core/gesture.js";
import {
  createInput,
  performSinglePointerSequence,
  pointInBounds,
  type RelativePoint,
} from "../../harness/core/input.js";
import type {
  InputBinding,
  InputSource,
} from "../../harness/core/inputBinding.js";
import { viewportPoint } from "../../harness/core/inputSequence.js";
import {
  CapabilityUnavailableError,
  IOS_TARGET,
  MACOS_TARGET,
  WEB_TARGET,
  type E2ETarget,
} from "../../harness/core/target.js";

interface RecordedStep {
  readonly kind: "move" | "down" | "up" | "pause" | "scroll" | "perform";
  readonly parameters?: Readonly<Record<string, unknown>>;
}

class RecordingPointerAction {
  readonly steps: RecordedStep[] = [];

  constructor(private readonly performError?: Error) {}

  move(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: "move", parameters });
    return this;
  }

  down(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: "down", parameters });
    return this;
  }

  up(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: "up", parameters });
    return this;
  }

  pause(duration: number): this {
    this.steps.push({ kind: "pause", parameters: { duration } });
    return this;
  }

  scroll(parameters: Readonly<Record<string, unknown>>): this {
    this.steps.push({ kind: "scroll", parameters });
    return this;
  }

  async perform(): Promise<void> {
    this.steps.push({ kind: "perform" });
    if (this.performError !== undefined) {
      throw this.performError;
    }
  }
}

function installRecordingBrowser(options?: {
  readonly executeError?: Error;
  readonly performError?: Error;
}): {
  readonly action: RecordingPointerAction;
  readonly calls: Array<{
    readonly type: string;
    readonly options: Readonly<Record<string, unknown>>;
  }>;
  readonly executeCalls: Array<{
    readonly script: string;
    readonly arguments: Readonly<Record<string, unknown>>;
  }>;
} {
  const action = new RecordingPointerAction(options?.performError);
  const calls: Array<{
    readonly type: string;
    readonly options: Readonly<Record<string, unknown>>;
  }> = [];
  const executeCalls: Array<{
    readonly script: string;
    readonly arguments: Readonly<Record<string, unknown>>;
  }> = [];
  const recordingBrowser = {
    action(type: string, options: Readonly<Record<string, unknown>>) {
      calls.push({ type, options });
      return action;
    },
    async execute(
      script: string,
      commandArguments: Readonly<Record<string, unknown>>,
    ) {
      executeCalls.push({ script, arguments: commandArguments });
      if (options?.executeError !== undefined) throw options.executeError;
    },
    async getElementRect() {
      return { x: 100, y: 200, width: 80, height: 40 };
    },
  };

  _setGlobal("browser", recordingBrowser, false);
  return { action, calls, executeCalls };
}

interface BidiInputCall {
  readonly context: string;
  readonly actions?: readonly unknown[];
}

function installBidiBrowser(options?: {
  readonly contexts?: readonly string[];
  readonly isBidi?: boolean;
  readonly performError?: Error;
  readonly releaseError?: Error;
}): {
  readonly classicCalls: string[];
  readonly getTreeCalls: Readonly<Record<string, unknown>>[];
  readonly performCalls: BidiInputCall[];
  readonly releaseCalls: BidiInputCall[];
} {
  const classicCalls: string[] = [];
  const getTreeCalls: Readonly<Record<string, unknown>>[] = [];
  const performCalls: BidiInputCall[] = [];
  const releaseCalls: BidiInputCall[] = [];
  const contextIds = options?.contexts ?? ["top-level-context"];

  _setGlobal(
    "browser",
    {
      isBidi: options?.isBidi ?? true,
      action() {
        classicCalls.push("action");
        throw new Error("classic browser.action must not be used on web");
      },
      async browsingContextGetTree(
        parameters: Readonly<Record<string, unknown>>,
      ) {
        getTreeCalls.push(parameters);
        return {
          contexts: contextIds.map((context) => ({ context })),
        };
      },
      async inputPerformActions(parameters: BidiInputCall) {
        performCalls.push(parameters);
        if (options?.performError !== undefined) {
          throw options.performError;
        }
      },
      async inputReleaseActions(parameters: BidiInputCall) {
        releaseCalls.push(parameters);
        if (options?.releaseError !== undefined) {
          throw options.releaseError;
        }
      },
      async getElementRect() {
        return { x: 100, y: 200, width: 80, height: 40 };
      },
    },
    false,
  );

  return { classicCalls, getTreeCalls, performCalls, releaseCalls };
}

test("relative point defaults to center and rounds fractional viewport coordinates", () => {
  assert.deepEqual(pointInBounds({ x: 100, y: 200, width: 80, height: 40 }), {
    coordinateSpace: "viewport",
    x: 140,
    y: 220,
  });
  assert.deepEqual(
    pointInBounds(
      { x: 100.2, y: 200.2, width: 80.4, height: 40.4 },
      { x: 0.25, y: 0.75 },
    ),
    { coordinateSpace: "viewport", x: 120, y: 231 },
  );

  if (false) {
    const relative: RelativePoint = { x: 0.5, y: 0.5 };
    // @ts-expect-error Relative points are not protocol viewport points.
    const _viewport: ReturnType<typeof viewportPoint> = relative;
    const viewport = viewportPoint(1, 1);
    // @ts-expect-error Viewport points are not relative points.
    const _relative: RelativePoint = viewport;
    // @ts-expect-error pointInBounds requires an untagged relative point.
    pointInBounds({ x: 0, y: 0, width: 10, height: 10 }, viewport);
  }
});

test("single-pointer fallback rejects a multi-source chord without replaying any source", async () => {
  const performed: InputSource[] = [];
  const binding: InputBinding = {
    async perform(source) {
      performed.push(source);
    },
    async performControlClick() {},
  };

  await assert.rejects(
    performSinglePointerSequence(
      binding,
      clickGesture(viewportPoint(20, 30), { whileHolding: ["Shift"] }),
    ),
    /exactly one pointer source/i,
  );
  assert.deepEqual(performed, []);

  await performSinglePointerSequence(
    binding,
    clickGesture(viewportPoint(20, 30)),
  );
  assert.equal(performed.length, 1);
});

test("pointInBounds rejects non-finite, empty, outside, and off-viewport coordinates", () => {
  assert.throws(
    () => pointInBounds({ x: 0, y: 0, width: 0, height: 10 }),
    /positive width and height/,
  );
  assert.throws(
    () => pointInBounds({ x: 0, y: 0, width: 10, height: Number.NaN }),
    /finite bounds/,
  );
  assert.throws(
    () =>
      pointInBounds({ x: 0, y: 0, width: 10, height: 10 }, { x: 1.1, y: 0.5 }),
    /between 0 and 1/,
  );
  assert.throws(
    () => pointInBounds({ x: -20, y: 0, width: 10, height: 10 }),
    /viewport coordinates/,
  );
  assert.throws(
    () =>
      pointInBounds(
        { x: 0, y: 0, width: 10, height: 10 },
        viewportPoint(1, 1) as unknown as RelativePoint,
      ),
    /relative pointer point.*coordinate space/i,
  );
});

test("web click uses one BiDi viewport move/down/up sequence and releases it", async () => {
  clearActionTrace();
  const recording = installBidiBrowser();
  const input = createInput(WEB_TARGET);

  await input.clickBounds({ x: 100, y: 200, width: 80, height: 40 });

  assert.deepEqual(recording.getTreeCalls, [{ maxDepth: 0 }]);
  assert.deepEqual(recording.performCalls, [
    {
      context: "top-level-context",
      actions: [
        {
          type: "pointer",
          id: "glaze-mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            {
              type: "pointerMove",
              origin: "viewport",
              x: 140,
              y: 220,
              duration: 120,
            },
            { type: "pointerDown", button: 0 },
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    },
  ]);
  assert.deepEqual(recording.releaseCalls, [{ context: "top-level-context" }]);
  assert.deepEqual(recording.classicCalls, []);
  assert.deepEqual(readActionTrace(), [
    {
      kind: "click",
      point: { coordinateSpace: "viewport", x: 140, y: 220 },
      transitions: ["move", "down", "up"],
      outcome: "succeeded",
    },
  ]);
});

test("web control click preserves the element contract but still uses BiDi coordinates", async () => {
  const recording = installBidiBrowser();
  const input = createInput(WEB_TARGET);

  await input.clickControl({ elementId: "web-control" } as WebdriverIO.Element);

  assert.deepEqual(recording.performCalls, [
    {
      context: "top-level-context",
      actions: [
        {
          type: "pointer",
          id: "glaze-mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            {
              type: "pointerMove",
              origin: "viewport",
              x: 140,
              y: 220,
              duration: 120,
            },
            { type: "pointerDown", button: 0 },
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    },
  ]);
  assert.deepEqual(recording.classicCalls, []);
});

test("web drag uses one duration-based BiDi move and never classic actions", async () => {
  clearActionTrace();
  const recording = installBidiBrowser();
  const input = createInput(WEB_TARGET);

  await input.dragBoundsBy(
    { x: 100, y: 200, width: 80, height: 40 },
    { x: 120, y: 80 },
  );

  assert.deepEqual(recording.performCalls, [
    {
      context: "top-level-context",
      actions: [
        {
          type: "pointer",
          id: "glaze-mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            {
              type: "pointerMove",
              origin: "viewport",
              x: 140,
              y: 220,
              duration: 120,
            },
            { type: "pointerDown", button: 0 },
            {
              type: "pointerMove",
              origin: "viewport",
              x: 260,
              y: 300,
              duration: 288,
            },
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    },
  ]);
  assert.deepEqual(recording.releaseCalls, [{ context: "top-level-context" }]);
  assert.deepEqual(recording.classicCalls, []);
  assert.deepEqual(readActionTrace(), [
    {
      kind: "drag",
      start: { coordinateSpace: "viewport", x: 140, y: 220 },
      end: { coordinateSpace: "viewport", x: 260, y: 300 },
      transitions: ["move", "down", "move", "up"],
      outcome: "succeeded",
    },
  ]);
});

test("native click uses the official Mac2 coordinate command and never classic actions", async () => {
  clearActionTrace();
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await input.clickBounds({ x: 100, y: 200, width: 80, height: 40 });

  assert.deepEqual(recording.executeCalls, [
    {
      script: "macos: click",
      arguments: { x: 140, y: 220 },
    },
  ]);
  assert.deepEqual(recording.calls, []);
  assert.deepEqual(recording.action.steps, []);
});

test("native control click preserves element identity for XCUIElement.click", async () => {
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await input.clickControl({
    elementId: "native-control",
  } as WebdriverIO.Element);

  assert.deepEqual(recording.executeCalls, [
    {
      script: "macos: click",
      arguments: { elementId: "native-control" },
    },
  ]);
  assert.deepEqual(recording.calls, []);
});

test("native drag honors Mac2's move floor without an extra pressed tick", async () => {
  clearActionTrace();
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await input.dragBoundsBy(
    { x: 100, y: 200, width: 80, height: 40 },
    { x: 120, y: 80 },
  );

  assert.deepEqual(recording.calls, [
    {
      type: "pointer",
      options: { parameters: { pointerType: "mouse" } },
    },
  ]);
  assert.deepEqual(recording.executeCalls, []);
  assert.deepEqual(recording.action.steps, [
    {
      kind: "move",
      parameters: { origin: "viewport", x: 140, y: 220, duration: 120 },
    },
    { kind: "down", parameters: { button: 0 } },
    {
      kind: "move",
      parameters: { origin: "viewport", x: 260, y: 300, duration: 288 },
    },
    { kind: "up", parameters: { button: 0 } },
    { kind: "perform" },
  ]);
});

test("web input fails closed when the session is not BiDi", async () => {
  const recording = installBidiBrowser({ isBidi: false });
  const input = createInput(WEB_TARGET);

  await assert.rejects(
    input.clickBounds({ x: 10, y: 20, width: 20, height: 10 }),
    /requires a WebDriver BiDi session/i,
  );
  assert.deepEqual(recording.getTreeCalls, []);
  assert.deepEqual(recording.performCalls, []);
  assert.deepEqual(recording.classicCalls, []);
});

test("web input rejects missing or ambiguous top-level browsing contexts", async () => {
  for (const contexts of [[], ["first", "second"]]) {
    const recording = installBidiBrowser({ contexts });
    const input = createInput(WEB_TARGET);

    await assert.rejects(
      input.clickBounds({ x: 10, y: 20, width: 20, height: 10 }),
      /exactly one top-level browsing context.*found (0|2)/i,
    );
    assert.deepEqual(recording.performCalls, []);
    assert.deepEqual(recording.releaseCalls, []);
    assert.deepEqual(recording.classicCalls, []);
  }
});

test("web input releases actions after a primary failure without masking it", async () => {
  clearActionTrace();
  const primaryError = new Error("BiDi perform failed");
  const recording = installBidiBrowser({
    performError: primaryError,
    releaseError: new Error("BiDi release failed"),
  });
  const input = createInput(WEB_TARGET);

  await assert.rejects(
    input.clickBounds({ x: 10, y: 20, width: 20, height: 10 }),
    (error: unknown) => error === primaryError,
  );
  assert.deepEqual(recording.releaseCalls, [{ context: "top-level-context" }]);
  assert.equal(readActionTrace()[0]?.outcome, "failed");
});

test("web input surfaces release failure when the action itself succeeded", async () => {
  clearActionTrace();
  const releaseError = new Error("BiDi release failed");
  installBidiBrowser({ releaseError });
  const input = createInput(WEB_TARGET);

  await assert.rejects(
    input.clickBounds({ x: 10, y: 20, width: 20, height: 10 }),
    (error: unknown) => error === releaseError,
  );
  assert.equal(readActionTrace()[0]?.outcome, "failed");
});

test("a rejected native coordinate click is traced as failed and preserves the driver error", async () => {
  clearActionTrace();
  const driverError = new Error("driver rejected pointer sequence");
  installRecordingBrowser({ executeError: driverError });
  const input = createInput(MACOS_TARGET);

  await assert.rejects(
    input.clickBounds({ x: 10, y: 20, width: 20, height: 10 }),
    (error: unknown) => error === driverError,
  );
  assert.deepEqual(readActionTrace(), [
    {
      kind: "click",
      point: { coordinateSpace: "viewport", x: 20, y: 25 },
      transitions: ["move", "down", "up"],
      outcome: "failed",
      error: {
        name: "Error",
        message: "driver rejected pointer sequence",
      },
    },
  ]);
});

test("recordAction deep-snapshots caller-provided failure metadata", () => {
  clearActionTrace();
  const point = { x: 20, y: 25 };
  const error = { name: "Before", message: "before" };
  const entry = {
    kind: "click" as const,
    point,
    transitions: ["move", "down", "up"] as const,
    outcome: "failed" as const,
    error,
  };

  recordAction(entry);
  point.x = 999;
  error.name = "After";
  error.message = "after";
  entry.point = { x: 888, y: 777 };
  entry.error = { name: "Replacement", message: "replacement" };

  const [recorded] = readActionTrace();
  assert.deepEqual(recorded, {
    kind: "click",
    point: { x: 20, y: 25 },
    transitions: ["move", "down", "up"],
    outcome: "failed",
    error: { name: "Before", message: "before" },
  });
  assert.equal(Object.isFrozen(recorded), true);
  assert.equal(
    recorded?.outcome === "failed" && Object.isFrozen(recorded.error),
    true,
  );
  assert.equal(
    recorded?.kind === "click" && Object.isFrozen(recorded.point),
    true,
  );
});

test("dragBoundsBy rejects invalid deltas before creating a pointer source", async () => {
  clearActionTrace();
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await assert.rejects(
    input.dragBoundsBy(
      { x: 100, y: 200, width: 80, height: 40 },
      { x: Number.POSITIVE_INFINITY, y: 0 },
    ),
    /finite delta/,
  );
  assert.deepEqual(recording.calls, []);
  assert.deepEqual(readActionTrace(), []);
});

const BOUNDS = { x: 100, y: 200, width: 80, height: 40 } as const;

test("web right-click sends a button-2 BiDi down/up and traces a rightClick", async () => {
  clearActionTrace();
  const recording = installBidiBrowser();
  const input = createInput(WEB_TARGET);

  await input.rightClick(BOUNDS);

  assert.deepEqual(recording.performCalls, [
    {
      context: "top-level-context",
      actions: [
        {
          type: "pointer",
          id: "glaze-mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            {
              type: "pointerMove",
              origin: "viewport",
              x: 140,
              y: 220,
              duration: 120,
            },
            { type: "pointerDown", button: 2 },
            { type: "pointerUp", button: 2 },
          ],
        },
      ],
    },
  ]);
  assert.deepEqual(recording.classicCalls, []);
  assert.deepEqual(readActionTrace(), [
    {
      kind: "rightClick",
      point: { coordinateSpace: "viewport", x: 140, y: 220 },
      outcome: "succeeded",
    },
  ]);
});

test("web double-click sends two BiDi clicks split by a protocol pause", async () => {
  clearActionTrace();
  const recording = installBidiBrowser();
  const input = createInput(WEB_TARGET);

  await input.doubleClick(BOUNDS);

  assert.deepEqual(recording.performCalls, [
    {
      context: "top-level-context",
      actions: [
        {
          type: "pointer",
          id: "glaze-mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            {
              type: "pointerMove",
              origin: "viewport",
              x: 140,
              y: 220,
              duration: 120,
            },
            { type: "pointerDown", button: 0 },
            { type: "pointerUp", button: 0 },
            { type: "pause", duration: 50 },
            { type: "pointerDown", button: 0 },
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    },
  ]);
  assert.deepEqual(readActionTrace(), [
    {
      kind: "doubleClick",
      point: { coordinateSpace: "viewport", x: 140, y: 220 },
      outcome: "succeeded",
    },
  ]);
});

test("web wheel sends a W3C wheel scroll source and traces the deltas", async () => {
  clearActionTrace();
  const recording = installBidiBrowser();
  const input = createInput(WEB_TARGET);

  await input.wheel(BOUNDS, 0, 240);

  assert.deepEqual(recording.performCalls, [
    {
      context: "top-level-context",
      actions: [
        {
          type: "wheel",
          id: "glaze-wheel",
          actions: [
            {
              type: "scroll",
              x: 140,
              y: 220,
              deltaX: 0,
              deltaY: 240,
              duration: 100,
            },
          ],
        },
      ],
    },
  ]);
  assert.deepEqual(recording.releaseCalls, [{ context: "top-level-context" }]);
  assert.deepEqual(recording.classicCalls, []);
  assert.deepEqual(readActionTrace(), [
    {
      kind: "wheel",
      point: { coordinateSpace: "viewport", x: 140, y: 220 },
      deltaX: 0,
      deltaY: 240,
      outcome: "succeeded",
    },
  ]);
});

test("native right-click builds a button-2 W3C pointer instead of macos: click", async () => {
  clearActionTrace();
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await input.rightClick(BOUNDS);

  assert.deepEqual(recording.executeCalls, []);
  assert.deepEqual(recording.calls, [
    { type: "pointer", options: { parameters: { pointerType: "mouse" } } },
  ]);
  assert.deepEqual(recording.action.steps, [
    {
      kind: "move",
      parameters: { origin: "viewport", x: 140, y: 220, duration: 120 },
    },
    { kind: "down", parameters: { button: 2 } },
    { kind: "up", parameters: { button: 2 } },
    { kind: "perform" },
  ]);
});

test("native double-click replays move/down/up + pause + down/up through the classic builder", async () => {
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await input.doubleClick(BOUNDS);

  assert.deepEqual(recording.executeCalls, []);
  assert.deepEqual(recording.action.steps, [
    {
      kind: "move",
      parameters: { origin: "viewport", x: 140, y: 220, duration: 120 },
    },
    { kind: "down", parameters: { button: 0 } },
    { kind: "up", parameters: { button: 0 } },
    { kind: "pause", parameters: { duration: 50 } },
    { kind: "down", parameters: { button: 0 } },
    { kind: "up", parameters: { button: 0 } },
    { kind: "perform" },
  ]);
});

test("native long-press holds the pointer down for the protocol hold duration", async () => {
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await input.longPress(BOUNDS);

  assert.deepEqual(recording.action.steps, [
    {
      kind: "move",
      parameters: { origin: "viewport", x: 140, y: 220, duration: 120 },
    },
    { kind: "down", parameters: { button: 0 } },
    { kind: "pause", parameters: { duration: 600 } },
    { kind: "up", parameters: { button: 0 } },
    { kind: "perform" },
  ]);
});

test("native wheel replays a classic W3C wheel scroll and never JavaScript injection", async () => {
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await input.wheel(BOUNDS, 0, 240);

  assert.deepEqual(recording.executeCalls, []);
  assert.deepEqual(recording.calls, [{ type: "wheel", options: undefined }]);
  assert.deepEqual(recording.action.steps, [
    {
      kind: "scroll",
      parameters: { x: 140, y: 220, deltaX: 0, deltaY: 240, duration: 100 },
    },
    { kind: "perform" },
  ]);
});

test("wheel rejects non-finite deltas before touching the driver", async () => {
  clearActionTrace();
  const recording = installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await assert.rejects(input.wheel(BOUNDS, Number.NaN, 0), /finite deltas/);
  assert.deepEqual(recording.calls, []);
  assert.deepEqual(readActionTrace(), []);
});

test("a thrown double-click still releases the BiDi actions and traces a failure", async () => {
  clearActionTrace();
  const primaryError = new Error("BiDi perform failed");
  const recording = installBidiBrowser({ performError: primaryError });
  const input = createInput(WEB_TARGET);

  await assert.rejects(
    input.doubleClick(BOUNDS),
    (error: unknown) => error === primaryError,
  );
  assert.deepEqual(recording.releaseCalls, [{ context: "top-level-context" }]);
  const [entry] = readActionTrace();
  assert.equal(entry?.kind, "doubleClick");
  assert.equal(entry?.outcome, "failed");
});

/**
 * A `browser` that records the synchronized multi-finger `actions([...])` batches
 * a touch pinch drives; `action(...)` returns a chainable no-op recorder so each
 * finger's move/down/move/up composes without performing on its own.
 */
function installTouchGestureBrowser(): { readonly actionsLengths: number[] } {
  const actionsLengths: number[] = [];
  const chain = {
    move() {
      return chain;
    },
    down() {
      return chain;
    },
    up() {
      return chain;
    },
  };
  _setGlobal(
    "browser",
    {
      action() {
        return chain;
      },
      async actions(list: readonly unknown[]) {
        actionsLengths.push(list.length);
      },
    },
    false,
  );
  return { actionsLengths };
}

test("touch pinch traces the gesture and drives one synchronized two-finger sequence", async () => {
  clearActionTrace();
  const recording = installTouchGestureBrowser();
  const input = createInput(IOS_TARGET);

  await input.pinch(BOUNDS, 2);

  assert.deepEqual(recording.actionsLengths, [2]);
  assert.deepEqual(readActionTrace(), [
    {
      kind: "pinch",
      center: { coordinateSpace: "viewport", x: 140, y: 220 },
      scale: 2,
      outcome: "succeeded",
    },
  ]);
});

test("pinch on a mouse-keyboard target fails as an unavailable capability without a trace", async () => {
  clearActionTrace();
  installRecordingBrowser();
  const input = createInput(MACOS_TARGET);

  await assert.rejects(
    input.pinch(BOUNDS),
    (error: unknown) =>
      error instanceof CapabilityUnavailableError &&
      error.capability === "multiTouch",
  );
  // The capability precondition is checked BEFORE the traced driver call.
  assert.deepEqual(readActionTrace(), []);
});

test("wheel on a touch target fails as the SAME unavailable-capability shape and traces the failure", async () => {
  clearActionTrace();
  installTouchGestureBrowser();
  const input = createInput(IOS_TARGET);

  await assert.rejects(
    input.wheel(BOUNDS, 0, 240),
    (error: unknown) =>
      error instanceof CapabilityUnavailableError &&
      error.capability === "scrollWheel",
  );
  const [entry] = readActionTrace();
  assert.equal(entry?.kind, "wheel");
  assert.equal(entry?.outcome, "failed");
});

test("a target may expose touch without replacing its registered pointer transport", async () => {
  const recording = installBidiBrowser();
  const hybridWebTarget = {
    ...WEB_TARGET,
    supports: [...WEB_TARGET.supports, "touch"],
  } as unknown as Readonly<E2ETarget>;

  await createInput(hybridWebTarget).clickBounds(BOUNDS);

  assert.equal(recording.performCalls.length, 1);
  assert.deepEqual(recording.classicCalls, []);
});

test("keyboard use on a target without keyboard capability fails with the shared typed error", async () => {
  installTouchGestureBrowser();

  await assert.rejects(
    createInput(IOS_TARGET).keyboard.press("Enter"),
    (error: unknown) =>
      error instanceof CapabilityUnavailableError &&
      error.capability === "keyboard" &&
      error.targetId === IOS_TARGET.id,
  );
});

test("an unregistered target fails before any platform input fallback", () => {
  const fakeTarget = {
    ...IOS_TARGET,
    id: "future-desktop",
    supports: ["accessibility", "pointer"],
  } as unknown as Readonly<E2ETarget>;

  assert.throws(
    () => createInput(fakeTarget),
    /No platform adapter registration for target "future-desktop"/,
  );
});
