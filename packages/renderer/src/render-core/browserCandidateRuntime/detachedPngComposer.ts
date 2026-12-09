import type { RasterDeviceSize } from '../capture/rasterOutput';
import type { SceneRasterizerComposeResultV1 } from '../candidateRenderHost';
import type { SceneRasterizerViewportV1 } from '../SceneRasterizer';
import { parseCandidateImageDimensions } from './candidateResourceDecoder';

export interface DetachedPngGeometry {
  readonly deviceLeft: number;
  readonly deviceTop: number;
  readonly deviceWidth: number;
  readonly deviceHeight: number;
}

export interface DetachedPngRoot {
  readonly rootId: string;
  readonly pngBytes: Uint8Array;
  readonly geometry: DetachedPngGeometry;
}

export interface DetachedPngBitmap {
  readonly width: number;
  readonly height: number;
  close(): void;
}

interface DetachedPngContext2D {
  fillStyle: string | CanvasGradient | CanvasPattern;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  drawImage(bitmap: DetachedPngBitmap, x: number, y: number): void;
}

interface DetachedPngSurface {
  width: number;
  height: number;
  getContext(type: '2d'): DetachedPngContext2D | null;
}

type DetachedPngCanvas = DetachedPngSurface &
  (
    | { toBlob(callback: (blob: Blob | null) => void, type: 'image/png'): void }
    | { convertToBlob(options: { type: 'image/png' }): Promise<Blob> }
  );

export interface DetachedPngComposerDependencies {
  readonly createCanvas: () => DetachedPngCanvas;
  readonly createBlob: (
    parts: readonly BlobPart[],
    options: BlobPropertyBag,
  ) => Blob;
  readonly createImageBitmap: (blob: Blob) => Promise<DetachedPngBitmap>;
}

export interface DetachedPngComposeInput {
  readonly roots: readonly DetachedPngRoot[];
  readonly viewport: SceneRasterizerViewportV1;
  readonly signal: AbortSignal;
  /** Independent roots normally must be disjoint; layered exports retain source order. */
  readonly overlap?: 'source-order';
  readonly deviceSize?: RasterDeviceSize;
}

export interface DetachedPngComposer {
  compose(
    input: DetachedPngComposeInput,
  ): Promise<SceneRasterizerComposeResultV1>;
}

const defaultDependencies: DetachedPngComposerDependencies = {
  createCanvas: () =>
    (typeof document === 'undefined'
      ? new OffscreenCanvas(1, 1)
      : document.createElement('canvas')) as unknown as DetachedPngCanvas,
  createBlob: (parts, options) => new Blob([...parts], options),
  createImageBitmap: (blob) => globalThis.createImageBitmap(blob),
};

function abortError(): DOMException {
  return new DOMException('Detached PNG composition aborted.', 'AbortError');
}

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortError();
}

function awaitAbortable<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  onLate?: (value: T) => void,
): Promise<T> {
  assertNotAborted(signal);
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = (): void => signal.removeEventListener('abort', onAbort);
    const finishFailure = (error: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const finishSuccess = (value: T): void => {
      if (settled) {
        try {
          onLate?.(value);
        } catch {
          // Late cleanup must never create an unhandled rejection.
        }
        return;
      }
      settled = true;
      cleanup();
      resolve(value);
    };
    const onAbort = (): void => finishFailure(abortError());

    signal.addEventListener('abort', onAbort, { once: true });
    void promise.then(finishSuccess, finishFailure);
    if (signal.aborted) finishFailure(abortError());
  });
}

function assertDeviceGeometry(root: DetachedPngRoot): void {
  const values = [
    root.geometry.deviceLeft,
    root.geometry.deviceTop,
    root.geometry.deviceWidth,
    root.geometry.deviceHeight,
  ];
  if (
    values.some((value) => !Number.isSafeInteger(value)) ||
    root.geometry.deviceWidth <= 0 ||
    root.geometry.deviceHeight <= 0
  ) {
    throw new Error(`Root ${root.rootId} has invalid device geometry.`);
  }
}

function rectanglesOverlap(
  left: DetachedPngRoot,
  right: DetachedPngRoot,
): boolean {
  const leftRight = left.geometry.deviceLeft + left.geometry.deviceWidth;
  const leftBottom = left.geometry.deviceTop + left.geometry.deviceHeight;
  const rightRight = right.geometry.deviceLeft + right.geometry.deviceWidth;
  const rightBottom = right.geometry.deviceTop + right.geometry.deviceHeight;
  if (
    !Number.isSafeInteger(leftRight) ||
    !Number.isSafeInteger(leftBottom) ||
    !Number.isSafeInteger(rightRight) ||
    !Number.isSafeInteger(rightBottom)
  ) {
    throw new Error('Root device geometry exceeds the safe integer range.');
  }
  return (
    Math.max(left.geometry.deviceLeft, right.geometry.deviceLeft) <
      Math.min(leftRight, rightRight) &&
    Math.max(left.geometry.deviceTop, right.geometry.deviceTop) <
      Math.min(leftBottom, rightBottom)
  );
}

function preflight(input: DetachedPngComposeInput): {
  width: number;
  height: number;
} {
  assertNotAborted(input.signal);
  const scaledWidth = input.viewport.width * input.viewport.scale;
  const scaledHeight = input.viewport.height * input.viewport.scale;
  const width = input.deviceSize?.width ?? Math.ceil(scaledWidth);
  const height = input.deviceSize?.height ?? Math.ceil(scaledHeight);
  if (
    !Number.isFinite(scaledWidth) ||
    !Number.isFinite(scaledHeight) ||
    scaledWidth <= 0 ||
    scaledHeight <= 0 ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error('Detached PNG viewport has invalid device dimensions.');
  }
  if (
    input.deviceSize &&
    (Math.abs(width - scaledWidth) >
      Number.EPSILON * Math.max(1, Math.abs(scaledWidth)) * 4 ||
      Math.abs(height - scaledHeight) >
        Number.EPSILON * Math.max(1, Math.abs(scaledHeight)) * 4)
  )
    throw new Error('Device size does not match the prepared viewport.');
  if (
    !Number.isSafeInteger(input.viewport.maxOutputBytes) ||
    input.viewport.maxOutputBytes <= 0
  ) {
    throw new Error('Detached PNG viewport has an invalid byte budget.');
  }
  for (const root of input.roots) {
    assertDeviceGeometry(root);
    const right = root.geometry.deviceLeft + root.geometry.deviceWidth;
    const bottom = root.geometry.deviceTop + root.geometry.deviceHeight;
    if (!Number.isSafeInteger(right) || !Number.isSafeInteger(bottom)) {
      throw new Error(
        `Root ${root.rootId} device geometry exceeds the safe integer range.`,
      );
    }
  }
  if (input.overlap !== 'source-order') {
    for (let left = 0; left < input.roots.length; left += 1) {
      for (let right = left + 1; right < input.roots.length; right += 1) {
        if (rectanglesOverlap(input.roots[left]!, input.roots[right]!)) {
          throw new Error(
            `Detached PNG root device rectangles overlap: ${input.roots[left]!.rootId} and ${input.roots[right]!.rootId}.`,
          );
        }
      }
    }
  }
  assertNotAborted(input.signal);
  return { width, height };
}

function solidBackgroundCss(rgba: number): string {
  const packed = rgba >>> 0;
  const red = (packed >>> 24) & 0xff;
  const green = (packed >>> 16) & 0xff;
  const blue = (packed >>> 8) & 0xff;
  const alpha = (packed & 0xff) / 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/** Both platform surfaces encode asynchronously; composition never depends on DOM scheduling. */
async function encodePng(canvas: DetachedPngCanvas): Promise<Blob> {
  if ('convertToBlob' in canvas)
    return canvas.convertToBlob({ type: 'image/png' });
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Detached PNG encoder returned a null blob.'));
    }, 'image/png');
  });
}

export function createDetachedPngComposer(
  overrides: Partial<DetachedPngComposerDependencies> = {},
): DetachedPngComposer {
  const dependencies = { ...defaultDependencies, ...overrides };
  return Object.freeze({
    async compose(
      input: DetachedPngComposeInput,
    ): Promise<SceneRasterizerComposeResultV1> {
      const { width, height } = preflight(input);
      const canvas = dependencies.createCanvas();
      let result: SceneRasterizerComposeResultV1 | undefined;
      let firstError: unknown;
      try {
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context)
          throw new Error('Detached PNG 2D compositor is unavailable.');
        if (input.viewport.background.kind === 'transparent') {
          context.clearRect(0, 0, width, height);
        } else {
          context.fillStyle = solidBackgroundCss(
            input.viewport.background.rgba,
          );
          context.fillRect(0, 0, width, height);
        }

        for (const root of input.roots) {
          assertNotAborted(input.signal);
          const blob = dependencies.createBlob(
            [new Uint8Array(root.pngBytes)],
            {
              type: 'image/png',
            },
          );
          assertNotAborted(input.signal);
          const bitmap = await awaitAbortable(
            Promise.resolve(dependencies.createImageBitmap(blob)),
            input.signal,
            (late) => late.close(),
          );
          let bitmapError: unknown;
          try {
            assertNotAborted(input.signal);
            if (
              bitmap.width !== root.geometry.deviceWidth ||
              bitmap.height !== root.geometry.deviceHeight
            ) {
              throw new Error(
                `Root ${root.rootId} bitmap dimensions do not match export geometry.`,
              );
            }
            context.drawImage(
              bitmap,
              root.geometry.deviceLeft,
              root.geometry.deviceTop,
            );
            assertNotAborted(input.signal);
          } catch (error) {
            bitmapError = error;
          }
          try {
            bitmap.close();
          } catch (error) {
            bitmapError ??= error;
          }
          if (bitmapError !== undefined) throw bitmapError;
        }

        assertNotAborted(input.signal);
        const blobPromise = encodePng(canvas);
        const encoded = await awaitAbortable(blobPromise, input.signal);
        assertNotAborted(input.signal);
        if (encoded.size > input.viewport.maxOutputBytes) {
          throw new Error(
            'Detached PNG encoded blob exceeds the output byte budget.',
          );
        }
        const buffer = await awaitAbortable(
          Promise.resolve(encoded.arrayBuffer()),
          input.signal,
        );
        assertNotAborted(input.signal);
        const bytes = new Uint8Array(buffer);
        if (bytes.length > input.viewport.maxOutputBytes) {
          throw new Error(
            'Detached PNG output exceeds the output byte budget.',
          );
        }
        const dimensions = parseCandidateImageDimensions(bytes, 'image/png');
        assertNotAborted(input.signal);
        if (dimensions.width !== width || dimensions.height !== height) {
          throw new Error(
            'Detached PNG output dimensions do not match the device viewport.',
          );
        }
        result = Object.freeze({
          pngBytes: new Uint8Array(bytes),
          width,
          height,
          diagnostics: Object.freeze([]),
        });
      } catch (error) {
        firstError = error;
      }
      try {
        canvas.width = 0;
      } catch (error) {
        firstError ??= error;
      }
      try {
        canvas.height = 0;
      } catch (error) {
        firstError ??= error;
      }
      if (firstError !== undefined) throw firstError;
      return result!;
    },
  });
}
