import { hashNativeSceneResourceEntry } from '@repo/engine/serialization';
import {
  type CandidateRenderRequiredResourceV1,
  type CandidateRenderResourceAcknowledgementV1,
} from '../candidateRenderContracts';
import {
  CANDIDATE_RENDER_LIMITS,
  isCandidatePixelCountWithinLimits,
} from '../candidateRenderLimits';
import {
  isVerifiedSceneResourceSource,
  type FrozenSceneFontResourceV1,
  type FrozenSceneImageResourceV1,
} from '../SceneResourceSource';
import type { SceneRasterizerRegisterResourcesInputV1 } from '../candidateRenderHost';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const MAX_JPEG_SEGMENTS = 1_024;
const MAX_JPEG_HEADER_BYTES = 1024 * 1024;
const MAX_CONCURRENT_RESOURCE_DECODES = 3;

type SupportedImageMime = Extract<
  CandidateRenderRequiredResourceV1,
  { readonly kind: 'image' }
>['mimeType'];

export interface CandidateImageDimensions {
  readonly width: number;
  readonly height: number;
}

export interface CandidateDecoderBitmap {
  readonly width: number;
  readonly height: number;
  close(): void;
}

interface CandidateDecoderBlob {
  readonly type: string;
}

interface CandidateDecoderContext2D {
  drawImage(bitmap: CandidateDecoderBitmap, x: number, y: number): void;
  getImageData(
    x: number,
    y: number,
    width: number,
    height: number,
  ): { readonly data: Uint8ClampedArray };
}

interface CandidateDecoderCanvas {
  readonly width: number;
  readonly height: number;
  getContext(type: '2d'): CandidateDecoderContext2D | null;
}

interface CandidateDecoderFontFace {
  load(): Promise<unknown>;
}

export interface CandidateResourceDecoderDependencies {
  readonly createBlob: (
    parts: readonly BlobPart[],
    options: BlobPropertyBag,
  ) => CandidateDecoderBlob;
  readonly createFontFace: (
    family: string,
    bytes: ArrayBuffer,
    descriptors: {
      readonly weight: string;
      readonly style: 'normal' | 'italic';
    },
  ) => CandidateDecoderFontFace;
  readonly createImageBitmap: (
    blob: CandidateDecoderBlob,
    options: {
      readonly imageOrientation: 'from-image';
      readonly premultiplyAlpha: 'none';
      readonly colorSpaceConversion: 'none';
    },
  ) => Promise<CandidateDecoderBitmap>;
  readonly createOffscreenCanvas: (
    width: number,
    height: number,
  ) => CandidateDecoderCanvas;
  readonly now: () => number;
}

export interface RetainedCandidateFont {
  readonly id: string;
  readonly contentHash: string;
  readonly family: string;
  readonly weight: number;
  readonly style: 'normal' | 'italic';
  readonly subsetTag?: string;
  readonly isFallback?: boolean;
  readonly bytes: Uint8Array;
}

export interface RetainedCandidateImage {
  readonly id: string;
  readonly contentHash: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface DecodedCandidateResources {
  readonly acknowledgements: readonly CandidateRenderResourceAcknowledgementV1[];
  readonly fonts: readonly RetainedCandidateFont[];
  readonly images: readonly RetainedCandidateImage[];
}

export interface CandidateResourceDecoder {
  decode(
    input: SceneRasterizerRegisterResourcesInputV1,
  ): Promise<DecodedCandidateResources>;
  dispose(): void;
}

export class CandidateResourceDeadlineError extends Error {
  constructor() {
    super('Candidate resource decoding deadline exceeded.');
    this.name = 'CandidateResourceDeadlineError';
  }
}

class CandidateResourceAbortError extends DOMException {
  constructor() {
    super('Candidate resource decoding aborted.', 'AbortError');
  }
}

function invalidImageHeader(message: string): never {
  throw new Error(`Invalid candidate image header: ${message}`);
}

function byteStringEquals(
  bytes: Uint8Array,
  offset: number,
  expected: string,
): boolean {
  if (offset < 0 || offset + expected.length > bytes.length) return false;
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected.charCodeAt(index)) return false;
  }
  return true;
}

function validDimensions(
  width: number,
  height: number,
): CandidateImageDimensions {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    invalidImageHeader('non-positive or non-integer dimensions');
  }
  return Object.freeze({ width, height });
}

function parsePngDimensions(bytes: Uint8Array): CandidateImageDimensions {
  if (bytes.length < 24) invalidImageHeader('truncated PNG IHDR');
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index])
      invalidImageHeader('PNG signature mismatch');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8, false) !== 13 || !byteStringEquals(bytes, 12, 'IHDR')) {
    invalidImageHeader('PNG must begin with a 13-byte IHDR');
  }
  return validDimensions(view.getUint32(16, false), view.getUint32(20, false));
}

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function parseJpegDimensions(bytes: Uint8Array): CandidateImageDimensions {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    invalidImageHeader('JPEG SOI mismatch');
  }
  const limit = Math.min(bytes.length, MAX_JPEG_HEADER_BYTES);
  let offset = 2;
  let segments = 0;
  while (offset < limit && segments < MAX_JPEG_SEGMENTS) {
    if (bytes[offset] !== 0xff)
      invalidImageHeader('JPEG marker prefix missing');
    while (offset < limit && bytes[offset] === 0xff) offset += 1;
    if (offset >= limit) invalidImageHeader('truncated JPEG marker');
    const marker = bytes[offset]!;
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break;
    if (
      marker === 0x01 ||
      marker === 0xd8 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }
    segments += 1;
    if (offset + 2 > limit) invalidImageHeader('truncated JPEG segment length');
    const segmentLength = (bytes[offset]! << 8) | bytes[offset + 1]!;
    if (segmentLength < 2 || offset + segmentLength > limit) {
      invalidImageHeader('invalid or out-of-bounds JPEG segment');
    }
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (segmentLength < 7) invalidImageHeader('truncated JPEG SOF');
      const height = (bytes[offset + 3]! << 8) | bytes[offset + 4]!;
      const width = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
      return validDimensions(width, height);
    }
    offset += segmentLength;
  }
  invalidImageHeader('JPEG SOF not found within bounded header scan');
}

function readUint24Le(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16)
  );
}

function parseWebpDimensions(bytes: Uint8Array): CandidateImageDimensions {
  if (
    bytes.length < 20 ||
    !byteStringEquals(bytes, 0, 'RIFF') ||
    !byteStringEquals(bytes, 8, 'WEBP')
  ) {
    invalidImageHeader('WebP RIFF/WEBP signature mismatch');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = view.getUint32(4, true) + 8;
  if (riffEnd < 20 || riffEnd > bytes.length)
    invalidImageHeader('truncated WebP RIFF');
  let offset = 12;
  while (offset + 8 <= riffEnd) {
    const chunkLength = view.getUint32(offset + 4, true);
    const payload = offset + 8;
    const chunkEnd = payload + chunkLength;
    if (!Number.isSafeInteger(chunkEnd) || chunkEnd > riffEnd) {
      invalidImageHeader('invalid WebP chunk length');
    }
    if (byteStringEquals(bytes, offset, 'VP8 ')) {
      if (
        chunkLength < 10 ||
        bytes[payload + 3] !== 0x9d ||
        bytes[payload + 4] !== 0x01 ||
        bytes[payload + 5] !== 0x2a
      ) {
        invalidImageHeader('invalid VP8 frame header');
      }
      return validDimensions(
        view.getUint16(payload + 6, true) & 0x3fff,
        view.getUint16(payload + 8, true) & 0x3fff,
      );
    }
    if (byteStringEquals(bytes, offset, 'VP8L')) {
      if (chunkLength < 5 || bytes[payload] !== 0x2f) {
        invalidImageHeader('invalid VP8L frame header');
      }
      const b1 = bytes[payload + 1]!;
      const b2 = bytes[payload + 2]!;
      const b3 = bytes[payload + 3]!;
      const b4 = bytes[payload + 4]!;
      return validDimensions(
        1 + b1 + ((b2 & 0x3f) << 8),
        1 + (b2 >>> 6) + (b3 << 2) + ((b4 & 0x0f) << 10),
      );
    }
    if (byteStringEquals(bytes, offset, 'VP8X')) {
      if (chunkLength < 10) invalidImageHeader('truncated VP8X frame header');
      return validDimensions(
        1 + readUint24Le(bytes, payload + 4),
        1 + readUint24Le(bytes, payload + 7),
      );
    }
    offset = chunkEnd + (chunkLength & 1);
  }
  invalidImageHeader('unknown WebP dimension-bearing variant');
}

export function parseCandidateImageDimensions(
  bytes: Uint8Array,
  mimeType: SupportedImageMime,
): CandidateImageDimensions {
  switch (mimeType) {
    case 'image/png':
      return parsePngDimensions(bytes);
    case 'image/jpeg':
      return parseJpegDimensions(bytes);
    case 'image/webp':
      return parseWebpDimensions(bytes);
  }
}

function defaultDependencies(): CandidateResourceDecoderDependencies {
  return {
    createBlob: (parts, options) => new Blob([...parts], options),
    createFontFace: (family, bytes, descriptors) =>
      new FontFace(family, bytes, descriptors),
    createImageBitmap: (blob, options) =>
      globalThis.createImageBitmap(blob as Blob, options),
    createOffscreenCanvas: (width, height) => {
      const canvas = new OffscreenCanvas(width, height);
      return canvas as unknown as CandidateDecoderCanvas;
    },
    now: () => performance.now(),
  };
}

function abortError(): CandidateResourceAbortError {
  return new CandidateResourceAbortError();
}

function isBoundaryError(error: unknown): boolean {
  return (
    error instanceof CandidateResourceDeadlineError ||
    error instanceof CandidateResourceAbortError
  );
}

function unsupported(
  required: CandidateRenderRequiredResourceV1,
  reason: string,
): CandidateRenderResourceAcknowledgementV1 {
  return Object.freeze({
    status: 'unsupported',
    kind: required.kind,
    id: required.id,
    contentHash: required.contentHash,
    byteLength: required.byteLength,
    reason,
  });
}

function fontMetadataMatches(
  required: Extract<CandidateRenderRequiredResourceV1, { kind: 'font' }>,
  stored: FrozenSceneFontResourceV1,
): boolean {
  return (
    stored.kind === 'font' &&
    stored.id === required.id &&
    stored.contentHash === required.contentHash &&
    stored.family === required.family &&
    stored.weight === required.weight &&
    stored.style === required.style &&
    stored.subsetTag === required.subsetTag &&
    Boolean(stored.isFallback) === Boolean(required.isFallback)
  );
}

function imageMetadataMatches(
  required: Extract<CandidateRenderRequiredResourceV1, { kind: 'image' }>,
  stored: FrozenSceneImageResourceV1,
): boolean {
  return (
    stored.kind === 'image' &&
    stored.id === required.id &&
    stored.contentHash === required.contentHash &&
    stored.mimeType === required.mimeType &&
    stored.declaredWidth === required.declaredWidth &&
    stored.declaredHeight === required.declaredHeight
  );
}

function fontContentHash(stored: FrozenSceneFontResourceV1): string {
  return hashNativeSceneResourceEntry('font', {
    id: stored.id,
    family: stored.family,
    weight: stored.weight,
    style: stored.style,
    ...(stored.subsetTag === undefined
      ? {}
      : { subsetTag: stored.subsetTag }),
    ...(stored.isFallback ? { isFallback: true } : {}),
    bytes: Array.from(stored.bytes),
  });
}

function imageContentHash(stored: FrozenSceneImageResourceV1): string {
  return hashNativeSceneResourceEntry('image', {
    id: stored.id,
    mimeType: stored.mimeType,
    width: stored.declaredWidth,
    height: stored.declaredHeight,
    bytes: Array.from(stored.bytes),
  });
}

type DecodedEntry = {
  readonly acknowledgement: CandidateRenderResourceAcknowledgementV1;
  readonly font?: RetainedCandidateFont;
  readonly image?: RetainedCandidateImage;
};

type ImageRequirement = Extract<
  CandidateRenderRequiredResourceV1,
  { kind: 'image' }
>;

type PreparedEntry =
  | { readonly kind: 'decoded'; readonly entry: DecodedEntry }
  | {
      readonly kind: 'font';
      readonly required: Extract<
        CandidateRenderRequiredResourceV1,
        { kind: 'font' }
      >;
    }
  | {
      readonly kind: 'image';
      readonly required: ImageRequirement;
      readonly bytes: Uint8Array<ArrayBuffer>;
    };

export function createCandidateResourceDecoder(
  overrides: Partial<CandidateResourceDecoderDependencies> = {},
): CandidateResourceDecoder {
  const dependencies = { ...defaultDependencies(), ...overrides };
  const lifetime = new AbortController();
  let disposed = false;

  const decode = async (
    input: SceneRasterizerRegisterResourcesInputV1,
  ): Promise<DecodedCandidateResources> => {
    const source = input.source;
    const verifiedSource = isVerifiedSceneResourceSource(source);
    const deadline = dependencies.now() + input.remainingMs;
    let reservedDecodedPixels = 0;
    const checkBoundary = (): void => {
      if (disposed || lifetime.signal.aborted || input.signal.aborted)
        throw abortError();
      if (
        !Number.isFinite(deadline) ||
        !Number.isFinite(input.remainingMs) ||
        input.remainingMs <= 0 ||
        dependencies.now() >= deadline
      ) {
        throw new CandidateResourceDeadlineError();
      }
    };

    const awaitBoundary = <T>(
      promise: Promise<T>,
      onLate?: (value: T) => void,
    ): Promise<T> => {
      checkBoundary();
      return new Promise<T>((resolve, reject) => {
        let settled = false;
        const timeoutState: { handle?: ReturnType<typeof setTimeout> } = {};
        const cleanup = (): void => {
          input.signal.removeEventListener('abort', onAbort);
          lifetime.signal.removeEventListener('abort', onAbort);
          if (timeoutState.handle !== undefined)
            clearTimeout(timeoutState.handle);
        };
        const settleFailure = (error: unknown): void => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        };
        const settleSuccess = (value: T): void => {
          if (settled) {
            try {
              onLate?.(value);
            } catch {
              // Late cleanup is best-effort and must not create an unhandled rejection.
            }
            return;
          }
          settled = true;
          cleanup();
          resolve(value);
        };
        const onAbort = (): void => settleFailure(abortError());

        input.signal.addEventListener('abort', onAbort, { once: true });
        lifetime.signal.addEventListener('abort', onAbort, { once: true });
        void promise.then(settleSuccess, settleFailure);

        if (input.signal.aborted || lifetime.signal.aborted) {
          settleFailure(abortError());
          return;
        }
        const remaining = deadline - dependencies.now();
        if (remaining <= 0) {
          settleFailure(new CandidateResourceDeadlineError());
          return;
        }
        timeoutState.handle = setTimeout(
          () => settleFailure(new CandidateResourceDeadlineError()),
          remaining,
        );
      });
    };

    const decodeFont = async (
      required: Extract<CandidateRenderRequiredResourceV1, { kind: 'font' }>,
    ): Promise<DecodedEntry> => {
      checkBoundary();
      const stored = source.getFontById(required.id);
      if (!stored)
        return { acknowledgement: unsupported(required, 'missing-source') };
      if (!fontMetadataMatches(required, stored)) {
        return {
          acknowledgement: unsupported(required, 'resource-identity-mismatch'),
        };
      }
      if (
        stored.byteLength !== required.byteLength ||
        stored.bytes.length !== required.byteLength
      ) {
        return {
          acknowledgement: unsupported(required, 'byte-length-mismatch'),
        };
      }
      const actualHash = verifiedSource
        ? stored.contentHash
        : fontContentHash(stored);
      checkBoundary();
      if (actualHash !== required.contentHash) {
        return {
          acknowledgement: unsupported(required, 'content-hash-mismatch'),
        };
      }
      const bytes = new Uint8Array(stored.bytes);
      try {
        checkBoundary();
        const face = dependencies.createFontFace(
          required.family,
          bytes.buffer,
          {
            weight: String(required.weight),
            style: required.style,
          },
        );
        checkBoundary();
        await awaitBoundary(Promise.resolve(face.load()));
        checkBoundary();
      } catch (error) {
        if (isBoundaryError(error)) throw error;
        return { acknowledgement: unsupported(required, 'font-decode-failed') };
      }
      const retained = Object.freeze({
        id: required.id,
        contentHash: required.contentHash,
        family: required.family,
        weight: required.weight,
        style: required.style,
        ...(required.subsetTag === undefined
          ? {}
          : { subsetTag: required.subsetTag }),
        ...(required.isFallback ? { isFallback: true } : {}),
        bytes,
      });
      return {
        acknowledgement: Object.freeze({
          status: 'ready',
          kind: 'font',
          id: required.id,
          contentHash: required.contentHash,
          byteLength: required.byteLength,
        }),
        font: retained,
      };
    };

    const prepareImage = (required: ImageRequirement): PreparedEntry => {
      checkBoundary();
      const stored = source.getImage(required.id);
      if (!stored) {
        return {
          kind: 'decoded',
          entry: { acknowledgement: unsupported(required, 'missing-source') },
        };
      }
      if (!imageMetadataMatches(required, stored)) {
        return {
          kind: 'decoded',
          entry: {
            acknowledgement: unsupported(
              required,
              'resource-identity-mismatch',
            ),
          },
        };
      }
      if (
        stored.byteLength !== required.byteLength ||
        stored.bytes.length !== required.byteLength
      ) {
        return {
          kind: 'decoded',
          entry: {
            acknowledgement: unsupported(required, 'byte-length-mismatch'),
          },
        };
      }
      if (
        !Number.isSafeInteger(required.declaredWidth) ||
        !Number.isSafeInteger(required.declaredHeight) ||
        required.declaredWidth <= 0 ||
        required.declaredHeight <= 0
      ) {
        return {
          kind: 'decoded',
          entry: {
            acknowledgement: unsupported(
              required,
              'invalid-declared-dimensions',
            ),
          },
        };
      }
      const actualHash = verifiedSource
        ? stored.contentHash
        : imageContentHash(stored);
      checkBoundary();
      if (actualHash !== required.contentHash) {
        return {
          kind: 'decoded',
          entry: {
            acknowledgement: unsupported(required, 'content-hash-mismatch'),
          },
        };
      }
      checkBoundary();
      const bytes = new Uint8Array(stored.bytes);
      let raw: CandidateImageDimensions;
      try {
        raw = parseCandidateImageDimensions(bytes, required.mimeType);
      } catch {
        checkBoundary();
        return {
          kind: 'decoded',
          entry: {
            acknowledgement: unsupported(required, 'image-header-invalid'),
          },
        };
      }
      checkBoundary();
      if (
        !isCandidatePixelCountWithinLimits(raw.width, raw.height) ||
        !isCandidatePixelCountWithinLimits(
          required.declaredWidth,
          required.declaredHeight,
        )
      ) {
        return {
          kind: 'decoded',
          entry: {
            acknowledgement: unsupported(required, 'image-limits-exceeded'),
          },
        };
      }
      const reservedPixels = Math.max(
        raw.width * raw.height,
        required.declaredWidth * required.declaredHeight,
      );
      if (
        !Number.isSafeInteger(reservedPixels) ||
        reservedPixels <= 0 ||
        reservedDecodedPixels >
          CANDIDATE_RENDER_LIMITS.maxPixels - reservedPixels
      ) {
        return {
          kind: 'decoded',
          entry: {
            acknowledgement: unsupported(required, 'image-limits-exceeded'),
          },
        };
      }
      reservedDecodedPixels += reservedPixels;
      return { kind: 'image', required, bytes };
    };

    const decodeImage = async (
      prepared: Extract<PreparedEntry, { kind: 'image' }>,
    ): Promise<DecodedEntry> => {
      const { required, bytes } = prepared;
      let bitmap: CandidateDecoderBitmap;
      try {
        checkBoundary();
        const blob = dependencies.createBlob([bytes], {
          type: required.mimeType,
        });
        checkBoundary();
        bitmap = await awaitBoundary(
          Promise.resolve(
            dependencies.createImageBitmap(blob, {
              imageOrientation: 'from-image',
              premultiplyAlpha: 'none',
              colorSpaceConversion: 'none',
            }),
          ),
          (late) => late.close(),
        );
      } catch (error) {
        if (isBoundaryError(error)) throw error;
        return {
          acknowledgement: unsupported(required, 'image-decode-failed'),
        };
      }

      try {
        checkBoundary();
        if (
          !Number.isSafeInteger(bitmap.width) ||
          !Number.isSafeInteger(bitmap.height) ||
          bitmap.width <= 0 ||
          bitmap.height <= 0
        ) {
          return {
            acknowledgement: unsupported(
              required,
              'invalid-decoded-dimensions',
            ),
          };
        }
        if (!isCandidatePixelCountWithinLimits(bitmap.width, bitmap.height)) {
          return {
            acknowledgement: unsupported(required, 'image-limits-exceeded'),
          };
        }
        if (
          bitmap.width !== required.declaredWidth ||
          bitmap.height !== required.declaredHeight
        ) {
          return {
            acknowledgement: unsupported(
              required,
              'decoded-dimensions-mismatch',
            ),
          };
        }
        const rgbaLength = bitmap.width * bitmap.height * 4;
        if (!Number.isSafeInteger(rgbaLength) || rgbaLength <= 0) {
          return {
            acknowledgement: unsupported(required, 'image-limits-exceeded'),
          };
        }
        checkBoundary();
        const canvas = dependencies.createOffscreenCanvas(
          bitmap.width,
          bitmap.height,
        );
        checkBoundary();
        const context = canvas.getContext('2d');
        if (!context)
          return {
            acknowledgement: unsupported(required, 'rgba-readback-failed'),
          };
        checkBoundary();
        context.drawImage(bitmap, 0, 0);
        checkBoundary();
        const pixels = context.getImageData(
          0,
          0,
          bitmap.width,
          bitmap.height,
        ).data;
        if (pixels.length !== rgbaLength) {
          return {
            acknowledgement: unsupported(required, 'rgba-length-mismatch'),
          };
        }
        checkBoundary();
        const rgba = new Uint8Array(pixels);
        const retained = Object.freeze({
          id: required.id,
          contentHash: required.contentHash,
          width: bitmap.width,
          height: bitmap.height,
          rgba,
        });
        return {
          acknowledgement: Object.freeze({
            status: 'ready',
            kind: 'image',
            id: required.id,
            contentHash: required.contentHash,
            byteLength: required.byteLength,
            decodedWidth: bitmap.width,
            decodedHeight: bitmap.height,
          }),
          image: retained,
        };
      } catch (error) {
        if (isBoundaryError(error)) throw error;
        return {
          acknowledgement: unsupported(required, 'rgba-readback-failed'),
        };
      } finally {
        bitmap.close();
      }
    };

    checkBoundary();
    const prepared = input.requiredResources.map(
      (required): PreparedEntry =>
        required.kind === 'font'
          ? { kind: 'font', required }
          : prepareImage(required),
    );
    const entries = new Array<DecodedEntry>(prepared.length);
    let nextIndex = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        checkBoundary();
        const index = nextIndex;
        if (index >= prepared.length) return;
        nextIndex += 1;
        const item = prepared[index]!;
        entries[index] =
          item.kind === 'decoded'
            ? item.entry
            : item.kind === 'font'
              ? await decodeFont(item.required)
              : await decodeImage(item);
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(MAX_CONCURRENT_RESOURCE_DECODES, prepared.length) },
        worker,
      ),
    );
    checkBoundary();
    return Object.freeze({
      acknowledgements: Object.freeze(
        entries.map(({ acknowledgement }) => acknowledgement),
      ),
      fonts: Object.freeze(
        entries.flatMap(({ font }) => (font === undefined ? [] : [font])),
      ),
      images: Object.freeze(
        entries.flatMap(({ image }) => (image === undefined ? [] : [image])),
      ),
    });
  };

  return Object.freeze({
    decode,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      lifetime.abort();
    },
  });
}
