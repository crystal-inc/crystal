import { browser, expect } from "@wdio/globals";

import { fixtureLabel } from "../../../harness/core/lifecycle/fixture.ts";
import {
  readResetStatus,
  resetFixtureLabel,
  type E2EResetStatus,
} from "../../../harness/core/lifecycle/reset.ts";
import type { Point, Rect } from "../../../harness/core/input/input.ts";
import { createHarness, type Harness } from "../../../harness/index.ts";
import { expectedClickSquareSize } from "./creation.contracts.ts";

interface ObservedPointerEvent {
  readonly type: "pointerdown" | "pointermove" | "pointerup";
  readonly isTrusted: boolean;
  readonly pointerId: number;
  readonly buttons: number;
  readonly order: number;
  readonly captureRequested: boolean;
  readonly captureHeld: boolean;
}

interface PointerObservation {
  readonly events: readonly ObservedPointerEvent[];
  readonly captureReleased: boolean;
}

type NativePointerObservationWindow = Window & {
  __glazeNativePointerEvents?: ObservedPointerEvent[];
  __glazeNativePointerPointerId?: number;
};

let initialBootId: string | undefined;
let previousResetGeneration = -1;

async function clickTestControlByAriaLabel(name: string): Promise<void> {
  const matchCount = await browser.execute((accessibleName: string) => {
    const matches = Array.from(
      document.querySelectorAll<HTMLButtonElement>("button"),
    ).filter(
      (candidate) => candidate.getAttribute("aria-label") === accessibleName,
    );
    if (matches.length === 1) matches[0]?.click();
    return matches.length;
  }, name);
  if (matchCount !== 1) {
    throw new Error(
      `Expected one test control named ${JSON.stringify(name)}, found ${matchCount}`,
    );
  }
}

function pointAt(bounds: Rect, x: number, y: number): Point {
  return {
    x: Math.round(bounds.x + bounds.width * x),
    y: Math.round(bounds.y + bounds.height * y),
  };
}

async function installCanvasObservation(): Promise<void> {
  await browser.execute(() => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLCanvasElement>("canvas"),
    );
    const canvas = candidates.find((candidate) => {
      const bounds = candidate.getBoundingClientRect();
      return bounds.width > 0 && bounds.height > 0;
    });
    if (canvas === undefined) {
      throw new Error(
        "Native pointer gate could not resolve the visible canvas",
      );
    }

    const observationWindow = window as NativePointerObservationWindow;
    observationWindow.__glazeNativePointerEvents = [];
    observationWindow.__glazeNativePointerPointerId = undefined;

    const observe = (event: PointerEvent): void => {
      let captureRequested = false;
      if (event.type === "pointerdown") {
        captureRequested = true;
        canvas.setPointerCapture(event.pointerId);
        observationWindow.__glazeNativePointerPointerId = event.pointerId;
      }
      const events = observationWindow.__glazeNativePointerEvents;
      if (events === undefined) {
        throw new Error("Native pointer observation state disappeared");
      }
      events.push({
        type: event.type as ObservedPointerEvent["type"],
        isTrusted: event.isTrusted,
        pointerId: event.pointerId,
        buttons: event.buttons,
        order: events.length,
        captureRequested,
        captureHeld: canvas.hasPointerCapture(event.pointerId),
      });
    };

    canvas.addEventListener("pointerdown", observe);
    canvas.addEventListener("pointermove", observe);
    canvas.addEventListener("pointerup", observe);
  });
}

async function readCanvasObservation(): Promise<PointerObservation> {
  return browser.execute(() => {
    const observationWindow = window as NativePointerObservationWindow;
    const events = observationWindow.__glazeNativePointerEvents ?? [];
    const pointerId = observationWindow.__glazeNativePointerPointerId;
    const candidates = Array.from(
      document.querySelectorAll<HTMLCanvasElement>("canvas"),
    );
    const canvas = candidates.find((candidate) => {
      const bounds = candidate.getBoundingClientRect();
      return bounds.width > 0 && bounds.height > 0;
    });
    if (canvas === undefined) {
      throw new Error("Native pointer gate lost the visible canvas");
    }
    return {
      events,
      captureReleased:
        pointerId !== undefined && !canvas.hasPointerCapture(pointerId),
    };
  });
}

async function openEmptyCanvas(harness: Harness): Promise<void> {
  let status: E2EResetStatus;
  if (initialBootId === undefined) {
    // Fixture setup deliberately uses the embedded driver's DOM click. The
    // native pointer path is the system under test and cannot bootstrap its
    // own acceptance gate.
    const coldFixtureLabel = fixtureLabel("empty-canvas");
    await browser.waitUntil(
      () =>
        browser.execute(
          (label: string) =>
            Array.from(
              document.querySelectorAll<HTMLButtonElement>("button"),
            ).some(
              (candidate) =>
                candidate.getAttribute("aria-label") === label ||
                candidate.textContent?.trim() === label,
            ),
          coldFixtureLabel,
        ),
      {
        timeout: 30_000,
        interval: 250,
        timeoutMsg: `Missing fixture control ${JSON.stringify(coldFixtureLabel)}`,
      },
    );
    await browser.execute((label: string) => {
      const fixture = Array.from(
        document.querySelectorAll<HTMLButtonElement>("button"),
      ).find(
        (candidate) =>
          candidate.getAttribute("aria-label") === label ||
          candidate.textContent?.trim() === label,
      );
      if (fixture === undefined) {
        throw new Error(`Missing fixture control ${JSON.stringify(label)}`);
      }
      fixture.click();
    }, coldFixtureLabel);
    await browser.waitUntil(
      () =>
        browser.execute(
          () =>
            document.querySelector('[aria-label="Canvas renderer: Metal"]') !==
              null &&
            Array.from(document.querySelectorAll("canvas")).some(
              (candidate) => {
                const bounds = candidate.getBoundingClientRect();
                return bounds.width > 0 && bounds.height > 0;
              },
            ),
        ),
      {
        timeout: 30_000,
        interval: 250,
        timeoutMsg: "Metal canvas did not become ready",
      },
    );

    const accessibilityControlName = "Adapt canvas for screen readers";
    const hasAccessibilityControl = await browser.execute(
      (name: string) =>
        Array.from(document.querySelectorAll<HTMLLabelElement>("label")).some(
          (label) =>
            label.textContent?.trim() === name && label.control !== null,
        ),
      accessibilityControlName,
    );
    if (!hasAccessibilityControl) {
      await browser.execute(() => {
        const preferences = Array.from(
          document.querySelectorAll<HTMLButtonElement>("button"),
        ).find((candidate) => candidate.textContent?.trim() === "Preferences");
        if (preferences === undefined) {
          throw new Error("Missing Preferences control");
        }
        preferences.click();
      });
    }
    await browser.waitUntil(
      () =>
        browser.execute(
          (name: string) =>
            Array.from(
              document.querySelectorAll<HTMLLabelElement>("label"),
            ).some(
              (label) =>
                label.textContent?.trim() === name && label.control !== null,
            ),
          accessibilityControlName,
        ),
      {
        timeout: 10_000,
        interval: 100,
        timeoutMsg: "Canvas accessibility control did not materialize",
      },
    );
    await browser.execute((name: string) => {
      const label = Array.from(
        document.querySelectorAll<HTMLLabelElement>("label"),
      ).find((candidate) => candidate.textContent?.trim() === name);
      const control =
        label?.control instanceof HTMLInputElement ? label.control : null;
      if (control === null) {
        throw new Error("Canvas accessibility control disappeared");
      }
      if (!control.checked) control.click();
    }, accessibilityControlName);
    await browser.waitUntil(
      () =>
        browser.execute(
          () => document.querySelector('[aria-label="Canvas"]') !== null,
        ),
      {
        timeout: 10_000,
        interval: 100,
        timeoutMsg: "Accessible canvas root did not materialize",
      },
    );
    status = await readResetStatus(harness.target, harness.automationProfile);
  } else {
    const previous = await readResetStatus(
      harness.target,
      harness.automationProfile,
    );
    await clickTestControlByAriaLabel(resetFixtureLabel("empty-canvas"));
    status = previous;
    await browser.waitUntil(
      async () => {
        status = await readResetStatus(
          harness.target,
          harness.automationProfile,
        );
        if (
          status.state === "failed" &&
          status.generation > previous.generation
        ) {
          throw new Error(
            `Embedded reset ${status.generation} failed: ${status.reason}`,
          );
        }
        return (
          status.state === "ready" &&
          status.fixtureId === "empty-canvas" &&
          status.generation > previous.generation
        );
      },
      {
        timeoutMsg: `Empty-canvas reset did not advance past generation ${previous.generation}`,
      },
    );
  }

  if (initialBootId === undefined) {
    if (status.state !== "idle" && status.state !== "ready") {
      throw new Error(
        `Native pointer cold fixture requires idle or ready reset status, received ${status.state}`,
      );
    }
    initialBootId = status.bootId;
  } else {
    if (status.state !== "ready") {
      throw new Error(
        `Native pointer cheap reset requires ready status, received ${status.state}`,
      );
    }
    expect(status.bootId).toBe(initialBootId);
    expect(status.generation).toBeGreaterThan(previousResetGeneration);
  }
  previousResetGeneration = status.generation;
}

function expectTrustedCapturedStream(
  observation: PointerObservation,
  expectedMotion: "click" | "drag",
): void {
  const events = observation.events;
  expect(events.length).toBeGreaterThanOrEqual(3);
  expect(events.map((event) => event.order)).toEqual(
    events.map((_, index) => index),
  );
  expect(events.every((event) => event.isTrusted)).toBe(true);

  const pointerIds = new Set(events.map((event) => event.pointerId));
  expect(pointerIds.size).toBe(1);
  const pointerId = events[0]?.pointerId;
  expect(pointerId).toBeDefined();
  expect(pointerId).not.toBe(0);

  const downIndex = events.findIndex((event) => event.type === "pointerdown");
  const upIndex = events.findIndex((event) => event.type === "pointerup");
  expect(downIndex).toBeGreaterThanOrEqual(0);
  expect(upIndex).toBeGreaterThan(downIndex);

  const down = events[downIndex];
  const up = events[upIndex];
  expect(down?.buttons).toBe(1);
  expect(down?.captureRequested).toBe(true);
  expect(down?.captureHeld).toBe(true);
  expect(up?.buttons).toBe(0);

  const capturedMoves = events.filter(
    (event, index) =>
      index > downIndex && index < upIndex && event.type === "pointermove",
  );
  if (expectedMotion === "drag") {
    expect(capturedMoves.length).toBeGreaterThan(0);
    expect(capturedMoves.every((event) => event.buttons === 1)).toBe(true);
    expect(capturedMoves.every((event) => event.captureHeld)).toBe(true);
  }
  expect(observation.captureReleased).toBe(true);
}

function expectSoleRectangle(
  snapshot: Awaited<ReturnType<Harness["editor"]["probe"]["refresh"]>>,
): void {
  expect(snapshot.nodeCount).toBe(1);
  expect(snapshot.nodes).toHaveLength(1);
  const node = snapshot.nodes[0];
  expect(node).toBeDefined();
  expect(node?.type).toBe("rect");
  expect(snapshot.selectedIds).toEqual(node === undefined ? [] : [node.id]);
}

describe("macOS embedded native pointer acceptance gate", function () {
  this.timeout(180_000);

  it("creates one rectangle by trusted captured native click", async () => {
    const harness = createHarness();
    await openEmptyCanvas(harness);

    const before = await harness.editor.probe.refresh();
    const canvas = await harness.editor.canvas.bounds();
    const click = pointAt(canvas, 0.45, 0.45);
    await installCanvasObservation();

    await harness.editor.selectTool("rectangle");
    await harness.editor.clickCanvas(click);

    const observation = await readCanvasObservation();
    expectTrustedCapturedStream(observation, "click");

    const after = await harness.editor.probe.refresh();
    expectSoleRectangle(after);
    const node = after.nodes[0];
    const expectedSize = expectedClickSquareSize(
      {
        width: before.application.innerWidth,
        height: before.application.innerHeight,
      },
      before.viewport.scale,
    );
    expect(node?.transform.width).toBe(expectedSize);
    expect(node?.transform.height).toBe(expectedSize);
  });

  it("cheap-resets the same boot and creates one rectangle by trusted captured native drag", async () => {
    const harness = createHarness();
    if (initialBootId === undefined) {
      throw new Error("The independent click gate did not establish a boot id");
    }
    await openEmptyCanvas(harness);

    const canvas = await harness.editor.canvas.bounds();
    const from = pointAt(canvas, 0.35, 0.35);
    const to = pointAt(canvas, 0.55, 0.5);
    await installCanvasObservation();

    await harness.editor.selectTool("rectangle");
    await harness.editor.dragCanvas(from, to);

    const observation = await readCanvasObservation();
    expectTrustedCapturedStream(observation, "drag");

    const after = await harness.editor.probe.refresh();
    expectSoleRectangle(after);
    const node = after.nodes[0];
    expect(node?.transform.width).toBeCloseTo(
      (to.x - from.x) / after.viewport.scale,
      5,
    );
    expect(node?.transform.height).toBeCloseTo(
      (to.y - from.y) / after.viewport.scale,
      5,
    );
  });
});
