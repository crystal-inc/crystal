/**
 * A text node's marks — glyphs, list markers, underlines and strikethroughs —
 * as vector outlines laid out by render-core (`outline_text_layout_payload`),
 * node-local. A vector export draws them instead of text, so the file never
 * depends on the reader having the fonts.
 */

/** Wire version — render-core's `TEXT_OUTLINES_VERSION`. */
export const TEXT_OUTLINES_VERSION = 1;

export interface TextOutline {
  /** Paragraph of the flattened text document. */
  readonly paragraph: number;
  /** Span of that paragraph whose paint fills the outline. */
  readonly span: number;
  /**
   * `null` fills with the span's own paint; otherwise a straight `0xRRGGBBAA`
   * (an authored decoration colour).
   */
  readonly rgba: number | null;
  /** SVG path data, node-local. */
  readonly d: string;
  /** The path's node-local bounds. */
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

export interface TextOutlines {
  readonly revision: number;
  readonly outlines: readonly TextOutline[];
}

/** Decode the outlines wire, or `null` when it is not a whole version-1 record. */
export function decodeTextOutlines(bytes: Uint8Array): TextOutlines | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.byteLength < 12 ||
    view.getUint32(0, true) !== TEXT_OUTLINES_VERSION
  )
    return null;
  const revision = view.getUint32(4, true);
  const count = view.getUint32(8, true);
  const text = new TextDecoder();
  const outlines: TextOutline[] = [];
  let at = 12;
  const HEADER = 32;
  for (let index = 0; index < count; index++) {
    if (at + HEADER > bytes.byteLength) return null;
    const length = view.getUint32(at + 28, true);
    if (at + HEADER + length > bytes.byteLength) return null;
    const rgba = view.getUint32(at + 8, true);
    const left = view.getFloat32(at + 12, true);
    const top = view.getFloat32(at + 16, true);
    outlines.push({
      paragraph: view.getUint32(at, true),
      span: view.getUint32(at + 4, true),
      rgba: rgba === 0 ? null : rgba,
      bounds: {
        x: left,
        y: top,
        width: view.getFloat32(at + 20, true) - left,
        height: view.getFloat32(at + 24, true) - top,
      },
      d: text.decode(bytes.subarray(at + HEADER, at + HEADER + length)),
    });
    at += HEADER + length;
  }
  return at === bytes.byteLength ? { revision, outlines } : null;
}
