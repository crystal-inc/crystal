// Loaded by fontNormalizerWorker.webkit.test.ts into a page on ANOTHER origin than the one
// serving this module, as `native:dev` serves the app: it drives the app's real font normalizer.
import type { NormalizeFontRequest } from '@repo/web-capture';
import { createAppFontNormalizer } from '../../src/host/fontNormalizerHost';

const normalize = createAppFontNormalizer();

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000)
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

Object.assign(globalThis, {
  async __normalizeFont(base64: string, request: NormalizeFontRequest) {
    try {
      let lost: string | undefined;
      const font = await normalize(fromBase64(base64), request, {
        onLost: (reason) => (lost = reason),
      });
      return font
        ? { font: { ...font, bytes: toBase64(font.bytes) } }
        : { error: `the font was lost: ${lost}` };
    } catch (error) {
      return { error: error instanceof Error ? error.name : String(error) };
    }
  },
});
