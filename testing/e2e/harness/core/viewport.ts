import { browser } from '@wdio/globals';

import {
  CapabilityUnavailableError,
  type E2ETarget,
} from './runtime/target.ts';

export interface ApplicationViewportSize {
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly devicePixelRatio: number;
}

export interface ViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface SavedViewport {
  restore(): Promise<ApplicationViewportSize>;
}

export interface ViewportAdapter {
  size(): Promise<ApplicationViewportSize>;
  resize(size: ViewportSize): Promise<ApplicationViewportSize>;
  save(): Promise<SavedViewport>;
  withSize<Result>(
    size: ViewportSize,
    run: (observed: ApplicationViewportSize) => Promise<Result>,
  ): Promise<Result>;
}

interface DriverWindowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function parseApplicationViewportSize(
  serialized: string,
): ApplicationViewportSize {
  const parsed: unknown = JSON.parse(serialized);
  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('WebDriver browsing context returned a non-object size');
  }
  const candidate = parsed as Readonly<Record<string, unknown>>;
  const { innerWidth, innerHeight, devicePixelRatio } = candidate;
  if (
    typeof innerWidth !== 'number' ||
    typeof innerHeight !== 'number' ||
    typeof devicePixelRatio !== 'number'
  ) {
    throw new Error(
      `WebDriver browsing context returned invalid application inner dimensions ${serialized}`,
    );
  }
  return { innerWidth, innerHeight, devicePixelRatio };
}

async function readApplicationViewportSize(): Promise<ApplicationViewportSize> {
  const serialized = await browser.execute(() =>
    JSON.stringify({
      innerWidth: globalThis.innerWidth,
      innerHeight: globalThis.innerHeight,
      devicePixelRatio: globalThis.devicePixelRatio,
    }),
  );
  if (typeof serialized !== 'string') {
    throw new Error('WebDriver browsing context did not serialize its size');
  }
  return parseApplicationViewportSize(serialized);
}

function validateRequestedSize(size: ViewportSize): void {
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    !Number.isInteger(size.width) ||
    !Number.isInteger(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  ) {
    throw new Error(
      `Viewport resize requires positive integer dimensions; received ${JSON.stringify(size)}`,
    );
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validateApplicationSize(
  size: ApplicationViewportSize,
  context: string,
): void {
  if (
    !Number.isFinite(size.innerWidth) ||
    !Number.isFinite(size.innerHeight) ||
    !Number.isFinite(size.devicePixelRatio) ||
    size.innerWidth <= 0 ||
    size.innerHeight <= 0 ||
    size.devicePixelRatio <= 0
  ) {
    throw new Error(
      `${context} returned invalid application inner dimensions ${JSON.stringify(size)}`,
    );
  }
}

function assertExactWebViewport(
  requested: ViewportSize,
  observed: ApplicationViewportSize,
  devicePixelRatio: number,
): void {
  if (
    observed.innerWidth !== requested.width ||
    observed.innerHeight !== requested.height ||
    observed.devicePixelRatio !== devicePixelRatio
  ) {
    throw new Error(
      `WebDriver BiDi could not honor requested application viewport ${requested.width}x${requested.height} at DPR ${devicePixelRatio}; observed ${observed.innerWidth}x${observed.innerHeight} at DPR ${observed.devicePixelRatio}`,
    );
  }
}

export async function initializeApplicationViewport(
  target: Readonly<E2ETarget>,
): Promise<ApplicationViewportSize | undefined> {
  if (target.os !== 'web') return undefined;

  const current = await readApplicationViewportSize();
  validateApplicationSize(current, 'Viewport initialization probe');

  const requested = {
    width: current.innerWidth,
    height: current.innerHeight,
  };
  await browser.setViewport({
    ...requested,
    devicePixelRatio: current.devicePixelRatio,
  });
  const observed = await readApplicationViewportSize();
  validateApplicationSize(observed, 'Viewport initialization verification');
  assertExactWebViewport(requested, observed, current.devicePixelRatio);
  return observed;
}

function assertMacosViewport(
  requested: ViewportSize,
  observed: ApplicationViewportSize,
): void {
  const widthDelta = Math.abs(requested.width - observed.innerWidth);
  const heightDelta = Math.abs(requested.height - observed.innerHeight);
  if (widthDelta > 2 || heightDelta > 2) {
    throw new Error(
      `macOS window driver could not honor requested application viewport ${requested.width}x${requested.height}; observed ${observed.innerWidth}x${observed.innerHeight}, supported tolerance is ±2x±2`,
    );
  }
}

function requestedMacosDriverSize(
  requested: ViewportSize,
  beforeRect: DriverWindowRect,
  beforeInner: ApplicationViewportSize,
): ViewportSize {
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

async function resizeMacosWindow(
  rect: DriverWindowRect,
  size: ViewportSize,
): Promise<void> {
  await browser.setWindowRect(rect.x, rect.y, size.width, size.height);
}

export function createViewportAdapter(
  target: Readonly<E2ETarget>,
): ViewportAdapter {
  const resize = async (
    size: ViewportSize,
  ): Promise<ApplicationViewportSize> => {
    validateRequestedSize(size);
    if (target.os === 'ios' || target.os === 'android') {
      throw new CapabilityUnavailableError('nativeWindow', target.id);
    }
    const beforeInner = await readApplicationViewportSize();
    validateApplicationSize(beforeInner, 'Viewport pre-resize probe');
    if (target.os === 'web') {
      await browser.setViewport({
        width: size.width,
        height: size.height,
        devicePixelRatio: beforeInner.devicePixelRatio,
      });
    } else {
      const beforeRect = await browser.getWindowRect();
      await resizeMacosWindow(
        beforeRect,
        requestedMacosDriverSize(size, beforeRect, beforeInner),
      );
    }
    const observed = await readApplicationViewportSize();
    validateApplicationSize(observed, 'Viewport post-resize probe');
    if (target.os === 'web') {
      assertExactWebViewport(size, observed, beforeInner.devicePixelRatio);
    } else {
      assertMacosViewport(size, observed);
    }
    return observed;
  };

  const save = async (): Promise<SavedViewport> => {
    if (target.os === 'ios' || target.os === 'android') {
      throw new CapabilityUnavailableError('nativeWindow', target.id);
    }
    const inner = await readApplicationViewportSize();
    validateApplicationSize(inner, 'Viewport save probe');
    const rect =
      target.os === 'macos' ? await browser.getWindowRect() : undefined;
    return {
      async restore(): Promise<ApplicationViewportSize> {
        if (target.os === 'web') {
          await browser.setViewport({
            width: inner.innerWidth,
            height: inner.innerHeight,
            devicePixelRatio: inner.devicePixelRatio,
          });
        } else {
          if (rect === undefined) {
            throw new Error(
              'macOS viewport restore is missing its saved window',
            );
          }
          await resizeMacosWindow(rect, {
            width: rect.width,
            height: rect.height,
          });
        }
        const observed = await readApplicationViewportSize();
        validateApplicationSize(observed, 'Viewport restore probe');
        const widthDelta = Math.abs(observed.innerWidth - inner.innerWidth);
        const heightDelta = Math.abs(observed.innerHeight - inner.innerHeight);
        const dimensionsChanged =
          target.os === 'web'
            ? widthDelta !== 0 || heightDelta !== 0
            : widthDelta > 2 || heightDelta > 2;
        const dprChanged = observed.devicePixelRatio !== inner.devicePixelRatio;
        if (dimensionsChanged || dprChanged) {
          throw new Error(
            `Viewport restore did not recover saved application viewport ${inner.innerWidth}x${inner.innerHeight} at DPR ${inner.devicePixelRatio}; observed ${observed.innerWidth}x${observed.innerHeight} at DPR ${observed.devicePixelRatio}`,
          );
        }
        return observed;
      },
    };
  };

  return {
    async size(): Promise<ApplicationViewportSize> {
      const observed = await readApplicationViewportSize();
      validateApplicationSize(observed, 'Viewport observation');
      return observed;
    },
    resize,
    save,
    async withSize<Result>(
      size: ViewportSize,
      run: (observed: ApplicationViewportSize) => Promise<Result>,
    ): Promise<Result> {
      const saved = await save();
      let outcome:
        | Readonly<{ kind: 'succeeded'; value: Result }>
        | Readonly<{ kind: 'failed'; error: unknown }>;
      try {
        outcome = { kind: 'succeeded', value: await run(await resize(size)) };
      } catch (error: unknown) {
        outcome = { kind: 'failed', error };
      }
      try {
        await saved.restore();
      } catch (restoreError: unknown) {
        if (outcome.kind === 'failed') {
          throw new AggregateError(
            [outcome.error, restoreError],
            `Viewport-sized callback failed: ${errorMessage(outcome.error)}; viewport restoration failed: ${errorMessage(restoreError)}`,
            { cause: outcome.error },
          );
        }
        throw restoreError;
      }
      if (outcome.kind === 'failed') throw outcome.error;
      return outcome.value;
    },
  };
}
