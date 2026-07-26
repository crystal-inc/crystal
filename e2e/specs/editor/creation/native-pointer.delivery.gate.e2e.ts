import { browser, expect } from "@wdio/globals";

import { fixtureLabel } from "../../../harness/core/lifecycle/fixture.ts";
import { resetFixtureLabel } from "../../../harness/core/lifecycle/reset.ts";
import type { Rect } from "../../../harness/core/input/input.ts";
import { createHarness } from "../../../harness/index.ts";

interface ObservedPointerEvent {
  readonly type: "click" | "pointerdown" | "pointermove" | "pointerup";
  readonly isTrusted: boolean;
  readonly buttons: number;
  readonly shiftKey: boolean;
  readonly pointerId: number | null;
  readonly targetTagName: string | null;
  readonly targetControlName: string | null;
}

type NativePointerObservationWindow = Window & {
  __glazeNativeDeliveryEvents?: ObservedPointerEvent[];
  __glazeNativeDeliveryProbeInstalled?: boolean;
};

async function openFixtureAndInstallProbe(): Promise<Rect> {
  const coldLabel = fixtureLabel("empty-canvas");
  const resetLabel = resetFixtureLabel("empty-canvas");
  await browser.waitUntil(
    async () =>
      await browser.execute(
        (candidateLabels: readonly string[]) => {
          const mountedLabels = new Set(
            Array.from(
              document.querySelectorAll<HTMLElement>("button"),
            ).flatMap((candidate) => [
              candidate.getAttribute("aria-label"),
              candidate.textContent?.trim() ?? null,
            ]),
          );
          return candidateLabels.some((label) => mountedLabels.has(label));
        },
        [resetLabel, coldLabel],
      ),
    {
      timeout: 30_000,
      interval: 250,
      timeoutMsg: `Missing fixture controls ${JSON.stringify([resetLabel, coldLabel])}`,
    },
  );
  await browser.execute(
    (candidateLabels: readonly string[]) => {
      const controls = Array.from(
        document.querySelectorAll<HTMLButtonElement>("button"),
      );
      const fixture = candidateLabels
        .map((label) =>
          controls.find(
            (candidate) =>
              candidate.getAttribute("aria-label") === label ||
              candidate.textContent?.trim() === label,
          ),
        )
        .find((candidate) => candidate !== undefined);
      if (fixture === undefined) {
        throw new Error(
          `Missing fixture controls ${JSON.stringify(candidateLabels)}`,
        );
      }
      fixture.click();
    },
    [resetLabel, coldLabel],
  );

  let bounds: Rect | null | undefined;
  await browser.waitUntil(
    async () => {
      bounds = await browser.execute(() => {
        const canvas = Array.from(
          document.querySelectorAll<HTMLCanvasElement>("canvas"),
        ).find((candidate) => {
          const rect = candidate.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        if (canvas === undefined) return null;
        const rect = canvas.getBoundingClientRect();
        const observationWindow = window as NativePointerObservationWindow;
        observationWindow.__glazeNativeDeliveryEvents = [];
        if (observationWindow.__glazeNativeDeliveryProbeInstalled !== true) {
          const observe = (event: MouseEvent): void => {
            const target =
              event.target instanceof Element ? event.target : null;
            observationWindow.__glazeNativeDeliveryEvents?.push({
              type: event.type as ObservedPointerEvent["type"],
              isTrusted: event.isTrusted,
              buttons: event.buttons,
              shiftKey: event.shiftKey,
              pointerId: event instanceof PointerEvent ? event.pointerId : null,
              targetTagName: target?.tagName.toLowerCase() ?? null,
              targetControlName:
                target
                  ?.closest("button,[role='button']")
                  ?.getAttribute("aria-label") ?? null,
            });
          };
          document.addEventListener("pointerdown", observe, true);
          document.addEventListener("pointermove", observe, true);
          document.addEventListener("pointerup", observe, true);
          document.addEventListener("click", observe, true);
          observationWindow.__glazeNativeDeliveryProbeInstalled = true;
        }
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        };
      });
      return bounds !== undefined && bounds !== null;
    },
    {
      timeout: 30_000,
      interval: 250,
      timeoutMsg: "Native delivery gate did not materialize a visible canvas",
    },
  );
  if (bounds === undefined || bounds === null) {
    throw new Error("Native delivery gate lost the visible canvas bounds");
  }

  return bounds;
}

describe("macOS embedded native pointer delivery gate", function () {
  this.timeout(120_000);

  it("delivers a trusted primary pointer stream to WKWebView", async () => {
    const harness = createHarness();
    const canvas = await openFixtureAndInstallProbe();

    await harness.input.clickBounds(canvas);

    const events = await browser.execute(
      () =>
        (window as NativePointerObservationWindow)
          .__glazeNativeDeliveryEvents ?? [],
    );
    expect(events.map((event) => event.type)).toEqual([
      "pointermove",
      "pointerdown",
      "pointerup",
      "click",
    ]);
    expect(events.every((event) => event.isTrusted)).toBe(true);
    expect(events.map((event) => event.buttons)).toEqual([0, 1, 0, 0]);
    expect(
      new Set(
        events
          .map((event) => event.pointerId)
          .filter((pointerId) => pointerId !== null),
      ).size,
    ).toBe(1);
  });

  it("delivers a trusted click to the shapes toolbar control", async () => {
    const harness = createHarness();
    await openFixtureAndInstallProbe();
    const shapesMenuBounds = await browser.execute(() => {
      const control = document.querySelector<HTMLElement>(
        '[aria-label="Shapes menu"]',
      );
      if (control === null) {
        throw new Error("Native delivery gate could not resolve Shapes menu");
      }
      const rect = control.getBoundingClientRect();
      return {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    });

    await harness.input.clickBounds(shapesMenuBounds);

    const result = await browser.execute(() => ({
      events:
        (window as NativePointerObservationWindow)
          .__glazeNativeDeliveryEvents ?? [],
      popupPresent:
        document.querySelector('[aria-label="Shapes options"]') !== null,
    }));
    const controlEvents = result.events.filter(
      (event) => event.targetControlName === "Shapes menu",
    );
    expect(controlEvents.map((event) => event.type)).toEqual([
      "pointermove",
      "pointerdown",
      "pointerup",
      "click",
    ]);
    expect(controlEvents.every((event) => event.isTrusted)).toBe(true);
    expect(
      controlEvents.map((event) => ({
        tagName: event.targetTagName,
        controlName: event.targetControlName,
      })),
    ).toEqual([
      { tagName: "svg", controlName: "Shapes menu" },
      { tagName: "svg", controlName: "Shapes menu" },
      { tagName: "svg", controlName: "Shapes menu" },
      { tagName: "svg", controlName: "Shapes menu" },
    ]);
    expect(result.popupPresent).toBe(true);
  });

  it("delivers trusted captured drag events while Shift is held", async () => {
    const harness = createHarness();
    const canvas = await openFixtureAndInstallProbe();

    await harness.input.dragBounds({
      bounds: canvas,
      from: { x: 0.35, y: 0.35 },
      to: { x: 0.55, y: 0.5 },
      whileHolding: ["Shift"],
    });

    const events = await browser.execute(
      () =>
        (window as NativePointerObservationWindow)
          .__glazeNativeDeliveryEvents ?? [],
    );
    const downIndex = events.findIndex((event) => event.type === "pointerdown");
    const upIndex = events.findIndex((event) => event.type === "pointerup");
    const dragMoves = events.filter(
      (event, index) =>
        index > downIndex && index < upIndex && event.type === "pointermove",
    );
    expect(downIndex).toBeGreaterThanOrEqual(0);
    expect(upIndex).toBeGreaterThan(downIndex);
    expect(dragMoves.length).toBeGreaterThan(0);
    expect(events.every((event) => event.isTrusted)).toBe(true);
    expect(
      events.slice(downIndex, upIndex + 1).every((event) => event.shiftKey),
    ).toBe(true);
    expect(dragMoves.every((event) => event.buttons === 1)).toBe(true);
  });
});
