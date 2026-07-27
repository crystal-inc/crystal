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
  size(): Promise<ApplicationInnerSize>;
  resize(size: WindowSize): Promise<ApplicationInnerSize>;
  save(): Promise<SavedWindow>;
  withSize<Result>(
    size: WindowSize,
    run: (observed: ApplicationInnerSize) => Promise<Result>,
  ): Promise<Result>;
}

interface DriverWindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function parseApplicationInnerSize(serialized: string): ApplicationInnerSize {
  const parsed: unknown = JSON.parse(serialized);
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("WebDriver browsing context returned a non-object size");
  }
  const candidate = parsed as Readonly<Record<string, unknown>>;
  const { innerWidth, innerHeight } = candidate;
  if (
    typeof innerWidth !== "number" ||
    typeof innerHeight !== "number"
  ) {
    throw new Error(
      `WebDriver browsing context returned invalid application inner dimensions ${serialized}`,
    );
  }
  return { innerWidth, innerHeight };
}

async function readApplicationInnerSize(): Promise<ApplicationInnerSize> {
  const serialized = await browser.execute(() =>
    JSON.stringify({
      innerWidth: globalThis.innerWidth,
      innerHeight: globalThis.innerHeight,
    }),
  );
  if (typeof serialized !== "string") {
    throw new Error("WebDriver browsing context did not serialize its size");
  }
  return parseApplicationInnerSize(serialized);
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  target: Readonly<E2ETarget>,
  requested: WindowSize,
  observed: ApplicationInnerSize,
  beforeRect: DriverWindowRect,
  beforeInner: ApplicationInnerSize,
): void {
  const widthTolerance =
    target.os === "macos"
      ? 2
      : Math.abs(beforeRect.width - beforeInner.innerWidth) + 2;
  const heightTolerance =
    target.os === "macos"
      ? 2
      : Math.abs(beforeRect.height - beforeInner.innerHeight) + 2;
  const widthDelta = Math.abs(requested.width - observed.innerWidth);
  const heightDelta = Math.abs(requested.height - observed.innerHeight);
  if (widthDelta > widthTolerance || heightDelta > heightTolerance) {
    throw new Error(
      `Window driver could not honor requested ${requested.width}x${requested.height}: application observed ${observed.innerWidth}x${observed.innerHeight}, supported tolerance is ±${widthTolerance}x±${heightTolerance}`,
    );
  }
}

function requestedDriverSize(
  target: Readonly<E2ETarget>,
  requested: WindowSize,
  beforeRect: DriverWindowRect,
  beforeInner: ApplicationInnerSize,
): WindowSize {
  if (target.os !== "macos") return requested;

  const physicalScale = beforeRect.width / beforeInner.innerWidth;
  if (!Number.isFinite(physicalScale) || physicalScale <= 0) {
    throw new Error(
      `macOS window driver returned an invalid physical scale ${physicalScale}`,
    );
  }
  const horizontalChrome =
    beforeRect.width - beforeInner.innerWidth * physicalScale;
  const verticalChrome =
    beforeRect.height - beforeInner.innerHeight * physicalScale;

  return {
    width: Math.round(requested.width * physicalScale + horizontalChrome),
    height: Math.round(requested.height * physicalScale + verticalChrome),
  };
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
): WindowAdapter {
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
    await resizeDriverWindow(
      target,
      beforeRect,
      requestedDriverSize(target, size, beforeRect, beforeInner),
    );
    const observed = await readApplicationInnerSize();
    validateApplicationSize(observed, "Window post-resize probe");
    assertWithinDriverTolerance(
      target,
      size,
      observed,
      beforeRect,
      beforeInner,
    );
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
    async size(): Promise<ApplicationInnerSize> {
      const observed = await readApplicationInnerSize();
      validateApplicationSize(observed, "Window observation");
      return observed;
    },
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
            `Window-sized callback failed: ${errorMessage(outcome.error)}; window restoration failed: ${errorMessage(restoreError)}`,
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
