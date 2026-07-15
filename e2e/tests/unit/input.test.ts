import assert from "node:assert/strict";
import test from "node:test";

import { _setGlobal } from "@wdio/globals";

import {
  clearActionTrace,
  readActionTrace,
  recordAction,
} from "../../harness/core/actionTrace.js";
import {
  clickBounds,
  dragBoundsBy,
  pointInBounds,
} from "../../harness/core/input.js";

interface RecordedStep {
  readonly kind: "move" | "down" | "up" | "perform";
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

  async perform(): Promise<void> {
    this.steps.push({ kind: "perform" });
    if (this.performError !== undefined) {
      throw this.performError;
    }
  }
}

function installRecordingBrowser(performError?: Error): {
  readonly action: RecordingPointerAction;
  readonly calls: Array<{
    readonly type: string;
    readonly options: Readonly<Record<string, unknown>>;
  }>;
} {
  const action = new RecordingPointerAction(performError);
  const calls: Array<{
    readonly type: string;
    readonly options: Readonly<Record<string, unknown>>;
  }> = [];
  const recordingBrowser = {
    action(type: string, options: Readonly<Record<string, unknown>>) {
      calls.push({ type, options });
      return action;
    },
  };

  _setGlobal("browser", recordingBrowser, false);
  return { action, calls };
}

test("relative point defaults to center and rounds fractional viewport coordinates", () => {
  assert.deepEqual(pointInBounds({ x: 100, y: 200, width: 80, height: 40 }), {
    x: 140,
    y: 220,
  });
  assert.deepEqual(
    pointInBounds(
      { x: 100.2, y: 200.2, width: 80.4, height: 40.4 },
      { x: 0.25, y: 0.75 },
    ),
    { x: 120, y: 231 },
  );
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
});

test("clickBounds performs an exact W3C viewport move/down/up sequence", async () => {
  clearActionTrace();
  const recording = installRecordingBrowser();

  await clickBounds({ x: 100, y: 200, width: 80, height: 40 });

  assert.deepEqual(recording.calls, [
    {
      type: "pointer",
      options: { parameters: { pointerType: "mouse" } },
    },
  ]);
  assert.deepEqual(recording.action.steps, [
    {
      kind: "move",
      parameters: { origin: "viewport", x: 140, y: 220, duration: 0 },
    },
    { kind: "down", parameters: { button: 0 } },
    { kind: "up", parameters: { button: 0 } },
    { kind: "perform" },
  ]);
  assert.deepEqual(readActionTrace(), [
    {
      kind: "click",
      point: { x: 140, y: 220 },
      transitions: ["move", "down", "up"],
      outcome: "succeeded",
    },
  ]);
});

test("dragBoundsBy performs an exact W3C move/down/move/up sequence", async () => {
  clearActionTrace();
  const recording = installRecordingBrowser();

  await dragBoundsBy(
    { x: 100, y: 200, width: 80, height: 40 },
    { x: 120, y: 80 },
  );

  assert.deepEqual(recording.action.steps, [
    {
      kind: "move",
      parameters: { origin: "viewport", x: 140, y: 220, duration: 0 },
    },
    { kind: "down", parameters: { button: 0 } },
    {
      kind: "move",
      parameters: { origin: "viewport", x: 260, y: 300, duration: 300 },
    },
    { kind: "up", parameters: { button: 0 } },
    { kind: "perform" },
  ]);
  assert.deepEqual(readActionTrace(), [
    {
      kind: "drag",
      start: { x: 140, y: 220 },
      end: { x: 260, y: 300 },
      transitions: ["move", "down", "move", "up"],
      outcome: "succeeded",
    },
  ]);
});

test("a rejected pointer sequence is traced as failed and never as a false success", async () => {
  clearActionTrace();
  const driverError = new Error("driver rejected pointer sequence");
  installRecordingBrowser(driverError);

  await assert.rejects(
    clickBounds({ x: 10, y: 20, width: 20, height: 10 }),
    (error: unknown) => error === driverError,
  );
  assert.deepEqual(readActionTrace(), [
    {
      kind: "click",
      point: { x: 20, y: 25 },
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

  await assert.rejects(
    dragBoundsBy(
      { x: 100, y: 200, width: 80, height: 40 },
      { x: Number.POSITIVE_INFINITY, y: 0 },
    ),
    /finite delta/,
  );
  assert.deepEqual(recording.calls, []);
  assert.deepEqual(readActionTrace(), []);
});
