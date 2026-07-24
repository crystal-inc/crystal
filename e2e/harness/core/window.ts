import { browser } from "@wdio/globals";

import {
  CapabilityUnavailableError,
  type E2ETarget,
} from "./runtime/target.ts";

export interface ApplicationInnerSize {
  readonly innerWidth: number;
  readonly innerHeight: number;
}

export interface WindowSize {
  readonly width: number;
  readonly height: number;
}

export interface SavedWindow {
  restore(): Promise<ApplicationInnerSize>;
}

export interface WindowAdapter {
  resize(size: WindowSize): Promise<ApplicationInnerSize>;
  save(): Promise<SavedWindow>;
  withSize<Result>(
    size: WindowSize,
    run: (observed: ApplicationInnerSize) => Promise<Result>,
  ): Promise<Result>;
}

export interface WindowProbe {
  refresh(): Promise<Readonly<{ application: ApplicationInnerSize }>>;
}

interface DriverWindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function validateRequestedSize(size: WindowSize): void {
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    !Number.isInteger(size.width) ||
    !Number.isInteger(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  ) {
    throw new Error(
      `Window resize requires positive integer dimensions; received ${JSON.stringify(size)}`,
    );
  }
}

function validateApplicationSize(
  size: ApplicationInnerSize,
  context: string,
): void {
  if (
    !Number.isFinite(size.innerWidth) ||
    !Number.isFinite(size.innerHeight) ||
    size.innerWidth <= 0 ||
    size.innerHeight <= 0
  ) {
    throw new Error(
      `${context} returned invalid application inner dimensions ${JSON.stringify(size)}`,
    );
  }
}

function assertWithinDriverTolerance(
  requested: WindowSize,
  observed: ApplicationInnerSize,
  beforeRect: DriverWindowRect,
  beforeInner: ApplicationInnerSize,
): void {
  const widthTolerance =
    Math.abs(beforeRect.width - beforeInner.innerWidth) + 2;
  const heightTolerance =
    Math.abs(beforeRect.height - beforeInner.innerHeight) + 2;
  const widthDelta = Math.abs(requested.width - observed.innerWidth);
  const heightDelta = Math.abs(requested.height - observed.innerHeight);
  if (widthDelta > widthTolerance || heightDelta > heightTolerance) {
    throw new Error(
      `Window driver could not honor requested ${requested.width}x${requested.height}: application observed ${observed.innerWidth}x${observed.innerHeight}, supported tolerance is ±${widthTolerance}x±${heightTolerance}`,
    );
  }
}

async function resizeDriverWindow(
  target: Readonly<E2ETarget>,
  rect: DriverWindowRect,
  size: WindowSize,
): Promise<void> {
  if (target.os === "web") {
    await browser.setWindowSize(size.width, size.height);
    return;
  }
  if (target.os === "macos") {
    await browser.setWindowRect(rect.x, rect.y, size.width, size.height);
    return;
  }
  throw new CapabilityUnavailableError("nativeWindow", target.id);
}

export function createWindowAdapter(
  target: Readonly<E2ETarget>,
  probe: WindowProbe,
): WindowAdapter {
  const readApplicationInnerSize = async (): Promise<ApplicationInnerSize> =>
    (await probe.refresh()).application;
  const resize = async (size: WindowSize): Promise<ApplicationInnerSize> => {
    validateRequestedSize(size);
    if (target.os === "ios" || target.os === "android") {
      throw new CapabilityUnavailableError("nativeWindow", target.id);
    }
    const [beforeRect, beforeInner] = await Promise.all([
      browser.getWindowRect(),
      readApplicationInnerSize(),
    ]);
    validateApplicationSize(beforeInner, "Window pre-resize probe");
    await resizeDriverWindow(target, beforeRect, size);
    const observed = await readApplicationInnerSize();
    validateApplicationSize(observed, "Window post-resize probe");
    assertWithinDriverTolerance(size, observed, beforeRect, beforeInner);
    return observed;
  };

  const save = async (): Promise<SavedWindow> => {
    if (target.os === "ios" || target.os === "android") {
      throw new CapabilityUnavailableError("nativeWindow", target.id);
    }
    const [rect, inner] = await Promise.all([
      browser.getWindowRect(),
      readApplicationInnerSize(),
    ]);
    validateApplicationSize(inner, "Window save probe");
    return {
      async restore(): Promise<ApplicationInnerSize> {
        await resizeDriverWindow(target, rect, {
          width: rect.width,
          height: rect.height,
        });
        const observed = await readApplicationInnerSize();
        validateApplicationSize(observed, "Window restore probe");
        const widthDelta = Math.abs(observed.innerWidth - inner.innerWidth);
        const heightDelta = Math.abs(observed.innerHeight - inner.innerHeight);
        if (widthDelta > 2 || heightDelta > 2) {
          throw new Error(
            `Window restore did not recover saved application size ${inner.innerWidth}x${inner.innerHeight}; observed ${observed.innerWidth}x${observed.innerHeight}`,
          );
        }
        return observed;
      },
    };
  };

  return {
    resize,
    save,
    async withSize<Result>(
      size: WindowSize,
      run: (observed: ApplicationInnerSize) => Promise<Result>,
    ): Promise<Result> {
      const saved = await save();
      let outcome:
        | Readonly<{ kind: "succeeded"; value: Result }>
        | Readonly<{ kind: "failed"; error: unknown }>;
      try {
        outcome = { kind: "succeeded", value: await run(await resize(size)) };
      } catch (error: unknown) {
        outcome = { kind: "failed", error };
      }
      try {
        await saved.restore();
      } catch (restoreError: unknown) {
        if (outcome.kind === "failed") {
          throw new AggregateError(
            [outcome.error, restoreError],
            "Window-sized callback and window restoration both failed",
            { cause: outcome.error },
          );
        }
        throw restoreError;
      }
      if (outcome.kind === "failed") throw outcome.error;
      return outcome.value;
    },
  };
}
