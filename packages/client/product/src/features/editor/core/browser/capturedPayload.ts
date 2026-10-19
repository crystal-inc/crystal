import type { BrowserCaptureResult } from '@/platform/BrowserHost';

/**
 * The most kept captures may weigh together, per host, in bytes (`capturedPayloadBytes`). A
 * capture past it is still answered to whoever asked for it, just not kept for the next ask.
 * crystal.design's whole page measured ~9 MB; the capture limits allow ~50.
 */
export const MAX_KEPT_CAPTURE_BYTES = 32_000_000;

/** Nesting past this is not a capture's shape; the rest is counted as nothing. */
const MAX_DEPTH = 256;

/**
 * What a successful capture holds in memory: the UTF-8 size of its layer tree as JSON — its
 * embedded images and fonts (data URLs) and every other string, key and number in it —
 * measured by walking the tree rather than serializing it. A result whose tree is not shaped
 * like a capture still weighs what it holds; it fails validation before anything uses it.
 */
export function capturedPayloadBytes(
  result: BrowserCaptureResult & { ok: true },
): number {
  return jsonBytes(result.layerTree, 0);
}

function jsonBytes(value: unknown, depth: number): number {
  switch (typeof value) {
    case 'string':
      return utf8Bytes(value) + 2;
    case 'number':
    case 'boolean':
      return String(value).length;
    case 'object': {
      if (value === null) return 4;
      if (depth >= MAX_DEPTH) return 0;
      // Brackets, plus a comma between each two members.
      let total = 1;
      if (Array.isArray(value)) {
        for (const item of value) total += jsonBytes(item, depth + 1) + 1;
        return Math.max(total, 2);
      }
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        // `"key":` and the member's comma.
        total +=
          utf8Bytes(key) +
          4 +
          jsonBytes((value as Record<string, unknown>)[key], depth + 1);
      }
      return Math.max(total, 2);
    }
    default:
      return 0;
  }
}

/** Printable ASCII: one byte a character. Anything else (control characters included) is counted. */
const ASCII = /^[\x20-\x7e]*$/;

/** `value`'s length in UTF-8, without encoding it. Data URLs are printable ASCII: the fast path. */
export function utf8Bytes(value: string): number {
  if (ASCII.test(value)) return value.length;
  let bytes = 0;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      // A surrogate pair is one 4-byte code point.
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
}
