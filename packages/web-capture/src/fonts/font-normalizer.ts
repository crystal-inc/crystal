import { CaptureLimitError } from '../capture-host';
import {
  MAX_PINNED_AXES,
  instancedFamilyName,
  isWoff2,
  planAxisPins,
  woff2DecodedSize,
} from './sfnt';
import {
  readVariationAxes,
  validateSfnt,
  type SfntFormat,
  type VariationAxis,
} from '@repo/shared';

/**
 * The two wasm operations font normalization needs. Node and the browser load the same wasm
 * differently (`./fonts/node`, `./fonts/browser`); the bytes they produce are identical.
 * Both reject on failure, which the normalizer answers with "no font" and the reason, except
 * that an instance larger than `maxBytes` rejects with `CaptureLimitError`.
 */
export interface FontWasmLoaders {
  /** The decoded font, in bytes of its own: decoding another one leaves them alone. */
  decompressWoff2(bytes: Uint8Array): Promise<Uint8Array>;
  /**
   * harfbuzz-subset instance: pin the given axes, keep all glyphs and `wght`. The result is
   * never copied out of wasm memory when it exceeds `maxBytes`.
   */
  instanceAxes(
    bytes: Uint8Array,
    pins: Readonly<Record<string, number>>,
    maxBytes: number,
  ): Promise<Uint8Array>;
}

/**
 * Called with the reason, at most once, when a font is answered `null`: the text it belongs to
 * is drawn with another one, and nothing else says why.
 */
export type OnFontLost = (reason: string) => void;

export interface NormalizeFontRequest {
  family: string;
  /** The variation coordinates the page rendered the text with (`font-variation-settings`, `opsz`). */
  variations: Readonly<Record<string, number>>;
  /** Byte budget for the source, the decoded font and any instance. */
  maxBytes: number;
}

export interface NormalizedFont {
  bytes: Uint8Array;
  format: SfntFormat;
  /** The input family, renamed `Family [axis value; …]` when axes were pinned. */
  family: string;
  /**
   * The SOURCE face's variation axes, read before anything was pinned. The instance is a pure
   * function of the source bytes, the family and `planAxisPins(sourceAxes, variations)`, so a
   * caller can tell two requests that would build the same instance apart from two that would
   * not without asking again. Absent from a host that does not report it.
   */
  sourceAxes?: Readonly<Record<string, VariationAxis>>;
}

/**
 * Turns the bytes a page actually loaded for a font into a renderer-ready TrueType/OpenType
 * face: WOFF2 decoded (its advertised size checked before decoding), the table directory
 * validated, and every rendered variation axis except `wght` pinned into the outlines.
 *
 * A font over `maxBytes` (compressed, advertised, decoded or instanced) throws
 * `CaptureLimitError`, so a capture can tell a blown budget from a bad font. Malformed,
 * unsupported or un-instanceable input resolves `null`, and tells `onLost` why.
 */
export function createFontNormalizer(
  loaders: FontWasmLoaders,
): (
  bytes: Uint8Array,
  request: NormalizeFontRequest,
  options?: { onLost?: OnFontLost },
) => Promise<NormalizedFont | null> {
  return async (source, request, options) => {
    /** A blown budget fails the capture; anything else costs this font. */
    const lost = (step: string, error: unknown): null => {
      if (error instanceof CaptureLimitError) throw error;
      options?.onLost?.(`${step}: ${String(error)}`);
      return null;
    };
    const { maxBytes } = request;
    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)
      throw new Error('Invalid source font byte budget');
    if (source.byteLength > maxBytes)
      throw new CaptureLimitError(
        'source font exceeds the compressed byte budget',
      );
    let bytes: Uint8Array = source.slice();
    let format: SfntFormat;
    let pins: Record<string, number>;
    let sourceAxes: Record<string, VariationAxis>;
    try {
      if (isWoff2(bytes)) {
        if (woff2DecodedSize(bytes) > maxBytes)
          throw new CaptureLimitError(
            'source font exceeds the decoded byte budget',
          );
        bytes = await loaders.decompressWoff2(bytes);
        if (bytes.byteLength > maxBytes)
          throw new CaptureLimitError(
            'source font exceeds the decoded byte budget',
          );
      }
      format = validateSfnt(bytes);
      sourceAxes = readVariationAxes(bytes);
      pins = planAxisPins(sourceAxes, request.variations);
    } catch (error) {
      return lost('reading the font', error);
    }
    const pinCount = Object.keys(pins).length;
    if (pinCount === 0)
      return { bytes, format, family: request.family, sourceAxes };
    try {
      if (pinCount > MAX_PINNED_AXES)
        throw new Error(`${pinCount} axes, at most ${MAX_PINNED_AXES}`);
      const instanced = await loaders.instanceAxes(bytes, pins, maxBytes);
      if (instanced.byteLength > maxBytes)
        throw new CaptureLimitError('font instance exceeds the byte budget');
      return {
        bytes: instanced,
        format: validateSfnt(instanced),
        family: instancedFamilyName(request.family, pins),
        sourceAxes,
      };
    } catch (error) {
      return lost('setting its axes', error);
    }
  };
}
