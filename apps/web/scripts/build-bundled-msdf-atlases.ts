/**
 * Build static MSDF atlases for bundled Inter (4 weight/italic slots).
 *
 * Charset: the "real-script" set (~1280 codepoints) — Basic Latin,
 * Latin-Ext A/B, Greek, Cyrillic(+supplement), Vietnamese
 * (Latin-Extended-Additional), general punctuation + super/subscript +
 * currency. Excludes the ~1170 rare blocks (math, box-drawing, dingbats,
 * technical symbols) nobody types in a design tool — those lazy-bake
 * per-char from the bundled TTF via the SDF re-bake observer the first
 * time they appear. The charset is committed at
 * `scripts/inter-real-scripts.charset.txt` so this Node build needs no
 * Python. Regenerate it AND the bold TTFs when `InterVariable*.ttf`
 * changes:
 *
 *   python3 - <<'PY'
 *   from fontTools.ttLib import TTFont
 *   from fontTools.varLib.instancer import instantiateVariableFont
 *   def keep(c): return (0x20<=c<=0x24F) or (0x370<=c<=0x52F) or (0x1E00<=c<=0x1EFF) or (0x2000<=c<=0x20CF)
 *   F="apps/web/src/assets/fonts"
 *   cps=set()
 *   for s in ("InterVariable.ttf","InterVariable-Italic.ttf"):
 *       cps |= {c for c in TTFont(f"{F}/{s}",lazy=True).getBestCmap() if keep(c)}
 *   open("apps/web/scripts/inter-real-scripts.charset.txt","w",encoding="utf-8").write("".join(map(chr,sorted(cps))))
 *   for s,d in [("InterVariable.ttf","InterVariable-Bold.ttf"),("InterVariable-Italic.ttf","InterVariable-BoldItalic.ttf")]:
 *       f=TTFont(f"{F}/{s}"); instantiateVariableFont(f,{"wght":700},inplace=True); f.save(f"{F}/{d}")
 *   PY
 *
 * Output: `inter-{regular,bold,italic,bold-italic}.json` plus one or more
 * `inter-{slot}.{N}.png` atlas pages under
 * `apps/web/public/fonts/inter-msdf/` (1280 glyphs span ~3 pages at 1024²).
 * The runtime path (`bootstrapInterFromMsdf`) loads each JSON and ALL of its
 * `pages` (multi-page aware), so every real-script Inter glyph paints on the
 * first frame with no msdfgen-wasm at app boot.
 *
 * Real bold: msdf-bmfont-xml can't instantiate a variable-font axis, so the
 * bold slots bake from pre-instantiated wght=700 static TTFs
 * (`InterVariable-Bold.ttf` / `InterVariable-BoldItalic.ttf`, committed,
 * produced by the snippet above). Regular/italic bake the wght=400 variable
 * defaults directly. The harfbuzz side (`bootstrapInterFromMsdf`) registers
 * the variable buffers with `axes: { wght }`, so layout metrics and the
 * painted glyphs agree on weight.
 *
 * SDF size/range MUST match the runtime worker (MSDF_GLYPH_SIZE /
 * SDF_PXRANGE) so dynamically-appended rare glyphs share the static atlas's
 * metrics.
 */

import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Variant {
  slot: 'regular' | 'bold' | 'italic' | 'bold-italic';
  ttf:
    | 'InterVariable.ttf'
    | 'InterVariable-Bold.ttf'
    | 'InterVariable-Italic.ttf'
    | 'InterVariable-BoldItalic.ttf';
}

interface MsdfBmfontJson {
  pages: string[];
  // The full schema has chars/kernings/info/common/distanceField, but we
  // only touch `pages` in this script — leave the rest as opaque carry-through.
  [key: string]: unknown;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(__dirname, '..');
const REPO_ROOT = resolve(WEB_ROOT, '../..');
const ATLAS_DIR = join(WEB_ROOT, 'public/fonts/inter-msdf');
const FONTS_DIR = join(WEB_ROOT, 'src/assets/fonts');
const MSDF_BMFONT = join(REPO_ROOT, 'node_modules/.bin/msdf-bmfont');

const VARIANTS: readonly Variant[] = [
  { slot: 'regular',     ttf: 'InterVariable.ttf' },
  { slot: 'bold',        ttf: 'InterVariable-Bold.ttf' },
  { slot: 'italic',      ttf: 'InterVariable-Italic.ttf' },
  { slot: 'bold-italic', ttf: 'InterVariable-BoldItalic.ttf' },
];

// MUST match @repo/renderer MSDF_GLYPH_SIZE (packages/renderer/src/shapes/text/msdf/index.ts).
// The runtime SDF worker bakes appended (non-Basic-Latin) glyphs at that size
// and grows the static BitmapFont in place; if the static bake ships a
// different `info.size`, PixiJS scales appended glyphs by
// `style.fontSize / font.fontSize` → ~2x-size + wrong-baseline glyphs on the
// first non-Latin keystroke. Can't import the constant directly without
// pulling pixi.js into this Node build script, so it's mirrored here.
const SDF_SIZE = '64';
// 64px Basic-Latin glyphs need more atlas room than 32px did. `--smart-size`
// + `--pot` shrink to the smallest power-of-two that fits, so this is a
// ceiling, not a fixed size.
const ATLAS_SIZE = '1024,1024';
const PADDING = '2';
// MUST match @repo/renderer SDF_PXRANGE (same module as MSDF_GLYPH_SIZE) so
// static + runtime-appended glyphs share one distance-field range.
const DISTANCE_RANGE = '4';

// Real-script charset, committed alongside this script (see header for the
// blocks it covers + the regen snippet). Read once at module load; a missing
// file fails fast in main() with a clear message.
const CHARSET_FILE = join(__dirname, 'inter-real-scripts.charset.txt');

function allOutputsExist(): boolean {
  for (const variant of VARIANTS) {
    const json = join(ATLAS_DIR, `inter-${variant.slot}.json`);
    if (!existsSync(json)) return false;
    // Multi-page: every page listed in the JSON must be on disk, not just a
    // single `inter-${slot}.png`.
    const { pages } = JSON.parse(readFileSync(json, 'utf8')) as MsdfBmfontJson;
    if (!pages?.length) return false;
    for (const page of pages) {
      if (!existsSync(join(ATLAS_DIR, page))) return false;
    }
  }
  return true;
}

async function runOne(variant: Variant): Promise<void> {
  const outPrefix = join(ATLAS_DIR, `inter-${variant.slot}`);
  const ttfPath = join(FONTS_DIR, variant.ttf);
  const charsetFile = CHARSET_FILE;
  const args = [
    '-f', 'json',
    '-o', outPrefix,
    '-i', charsetFile,
    '-s', SDF_SIZE,
    '-m', ATLAS_SIZE,
    '-p', PADDING,
    '-r', DISTANCE_RANGE,
    '-t', 'msdf',
    '--smart-size',
    '--pot',
    ttfPath,
  ];
  console.log(`[build-atlases] baking ${variant.slot}…`);
  await new Promise<void>((res, rej) => {
    const child = spawn(MSDF_BMFONT, args, { stdio: 'inherit' });
    child.on('error', rej);
    child.on('close', (code) =>
      code === 0 ? res() : rej(new Error(`msdf-bmfont exited ${code}`)),
    );
  });
  // msdf-bmfont-xml ignores the -o filename for the JSON output (it always
  // writes `<font-face>.json`, see CLI help: "font filename always set to
  // font-face name"). Each slot now bakes from a DISTINCT TTF
  // (regular/bold/italic/bold-italic → four different faces), so the JSONs no
  // longer clobber — but they still land under the face name. Rename to the
  // slot's canonical name. The `-o` prefix already named the page PNG(s)
  // `inter-${slot}.{N}.png` and the embedded `pages` array references them
  // verbatim, so it's left untouched — multi-page aware (single-page bakes
  // emit `inter-${slot}.png`; either way the array is authoritative for the
  // runtime loader).
  const ttfFaceName = basename(variant.ttf, '.ttf');
  const generatedJson = join(ATLAS_DIR, `${ttfFaceName}.json`);
  const targetJson = `${outPrefix}.json`;
  if (!existsSync(generatedJson)) return;
  if (generatedJson !== targetJson) {
    writeFileSync(targetJson, readFileSync(generatedJson, 'utf8'));
    unlinkSync(generatedJson);
  }
}

const ifMissing = process.argv.includes('--if-missing');

if (ifMissing && allOutputsExist()) {
  console.log('[build-atlases] all atlas files exist, skipping (--if-missing)');
  process.exit(0);
}

if (!existsSync(MSDF_BMFONT)) {
  console.error(
    `[build-atlases] msdf-bmfont not found at ${MSDF_BMFONT} — ` +
      `run \`pnpm install\` first.`,
  );
  process.exit(1);
}

if (!existsSync(CHARSET_FILE)) {
  console.error(
    `[build-atlases] charset not found at ${CHARSET_FILE} — ` +
      `regenerate it with the fonttools snippet in this file's header.`,
  );
  process.exit(1);
}

for (const variant of VARIANTS) {
  const ttfPath = join(FONTS_DIR, variant.ttf);
  if (!existsSync(ttfPath)) {
    console.error(
      `[build-atlases] source font not found at ${ttfPath} — ` +
        `the bold/bold-italic TTFs are fonttools-instanced (see header).`,
    );
    process.exit(1);
  }
}

mkdirSync(ATLAS_DIR, { recursive: true });

for (const variant of VARIANTS) {
  await runOne(variant);
}
console.log(`[build-atlases] all ${VARIANTS.length} atlases generated in ${ATLAS_DIR}`);
