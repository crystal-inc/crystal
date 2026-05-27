import { AssetPack } from '@assetpack/core';
import { msdfFont } from '@assetpack/core/webfont';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(__dirname, '..');

// `{msdf}` in the folder name is AssetPack v1.x's tag convention: it
// injects `msdf` into every child asset's metaData, which is what the
// `msdfFont` pipe's `test()` gate checks (`asset.allMetaData.msdf`)
// before transforming. Without the tag, AssetPack passes TTFs through
// unchanged. Tagging the folder keeps the TTF filenames clean.
const SRC = resolve(webRoot, 'src/assets/fonts/msdf-sources{msdf}');
const OUT = resolve(webRoot, 'src/assets/fonts/msdf');

if (!existsSync(SRC)) {
  console.error(`MSDF source dir missing: ${SRC}`);
  console.error('Place Inter TTF files (Regular, Bold, Italic, BoldItalic) under that path then re-run.');
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });

// Charset baked into the static MSDF atlas — covers the languages a design
// tool ships supporting out of the box without round-tripping through the
// dynamic SDF worker. Without this list the underlying `msdf-bmfont-xml`
// defaults to "Western" (basic ASCII, ~95 chars) and Polish / Cyrillic /
// Vietnamese render as `.notdef` tofu boxes on the bundled Inter binary.
//
// Ranges (~1100 codepoints total — fits a 2048×2048 page at 64px cells):
//   - Basic Latin               U+0020..U+007E   ASCII
//   - Latin-1 Supplement         U+00A0..U+00FF   ñ á é í ó ú ü ç …
//   - Latin Extended-A           U+0100..U+017F   ą ć ę ł ó ś ż ź Ø Ł …  ← Polish
//   - Latin Extended-B           U+0180..U+024F   ƒ ǎ ǚ … (mostly IPA & Eastern European)
//   - Spacing Modifier Letters   U+02B0..U+02FF   ʼ ʹ ʿ (used in transliteration)
//   - Combining Diacritical Marks U+0300..U+036F  ̀ ́ ̃ (accent overlays)
//   - Greek + Coptic             U+0370..U+03FF   Α β γ Δ …
//   - Cyrillic                   U+0400..U+04FF   А б в г д Я …  ← Russian, Ukrainian, Bulgarian, …
//   - Vietnamese precomposed     U+1EA0..U+1EF9   ạ ả ấ ầ …
//   - Common punctuation         U+2010..U+203A   – — ‘ ’ “ ” … ‹ ›
//   - Currency symbols           U+20A0..U+20CF   € £ ¥ ₹ ₿ …
//   - General Punctuation other  U+2070..U+2079   ⁰ ¹ ² ³ (superscripts used in design)
//
// Anything outside this set (CJK ideographs, Devanagari, Arabic, …) still
// routes through the CJK system-fallback chain or the dynamic SDF worker,
// per `apps/web/.../cjkFallbackManifest.ts` and `subsetLoadObserver`.
function rangeChars(from: number, to: number): string {
  let out = '';
  for (let cp = from; cp <= to; cp++) out += String.fromCodePoint(cp);
  return out;
}
const CHARSET =
  rangeChars(0x0020, 0x007e) +
  rangeChars(0x00a0, 0x00ff) +
  rangeChars(0x0100, 0x017f) +
  rangeChars(0x0180, 0x024f) +
  rangeChars(0x02b0, 0x02ff) +
  rangeChars(0x0300, 0x036f) +
  rangeChars(0x0370, 0x03ff) +
  rangeChars(0x0400, 0x04ff) +
  rangeChars(0x1ea0, 0x1ef9) +
  rangeChars(0x2010, 0x203a) +
  rangeChars(0x2070, 0x2079) +
  rangeChars(0x20a0, 0x20cf);

const pack = new AssetPack({
  entry: SRC,
  output: OUT,
  pipes: [
    msdfFont({
      font: {
        fontSize: 64,
        distanceRange: 4,
        charset: CHARSET,
        // 2048² holds ~1024 cells at 64px each — enough for our ~1100-char
        // charset (the multi-page packer in msdf-bmfont-xml spills into a
        // second page if the first overflows, which we accept; PixiJS
        // BitmapFont supports multi-page atlases natively).
        textureSize: [2048, 2048],
      },
    }),
  ],
});
await pack.run();
console.log(`MSDF fonts generated. Charset: ${CHARSET.length} characters.`);
