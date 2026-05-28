/**
 * Build static MSDF atlases for bundled Inter (4 weight/italic slots,
 * Basic Latin charset 0x20–0x7E). Output lands under
 * `apps/web/public/fonts/inter-msdf/inter-{regular,bold,italic,bold-italic}.{json,png}`
 * and is served as a static asset at runtime.
 *
 * The runtime path (`bootstrapInterFromMsdf`) loads these JSON/PNG pairs
 * and registers the resulting PixiJS BitmapFonts directly — no
 * msdfgen-wasm touched at app boot for Inter Basic Latin. Other scripts
 * (Latin-Ext, Cyrillic, Greek, Vietnamese) lazy-bake via the SDF worker
 * the first time a covered codepoint appears in the doc.
 *
 * Bold/bold-italic limitation: msdf-bmfont-xml does NOT expose a CLI
 * flag for variable-font axis instantiation. `InterVariable.ttf` is
 * wght=400 by default, so the "bold" + "bold-italic" outputs of this
 * script ship at visual weight 400, not 700. The runtime registry still
 * distinguishes the slots (so `font-weight: 700` resolves to the bold
 * atlas), but the glyphs themselves render at regular thickness until
 * proper variable-axis baking lands. Follow-up options ranked by effort:
 *   1. Patch msdf-bmfont-xml to expose opentype.js `Font.variations`.
 *   2. Switch to Chlumsky's `msdf-atlas-gen` (C++ CLI, supports axes).
 *   3. Pre-instantiate static bold TTFs with fonttools, bake those.
 * TODO(font-bold-axis): bake bold/bold-italic at wght=700.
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
  ttf: 'InterVariable.ttf' | 'InterVariable-Italic.ttf';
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
  { slot: 'bold',        ttf: 'InterVariable.ttf' },
  { slot: 'italic',      ttf: 'InterVariable-Italic.ttf' },
  { slot: 'bold-italic', ttf: 'InterVariable-Italic.ttf' },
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

// Basic Latin 0x20–0x7E (95 codepoints, excludes control chars).
const CHARSET = Array.from({ length: 0x7F - 0x20 }, (_, i) =>
  String.fromCodePoint(0x20 + i),
).join('');

function allOutputsExist(): boolean {
  for (const variant of VARIANTS) {
    const json = join(ATLAS_DIR, `inter-${variant.slot}.json`);
    const png = join(ATLAS_DIR, `inter-${variant.slot}.png`);
    if (!existsSync(json) || !existsSync(png)) return false;
  }
  return true;
}

async function runOne(variant: Variant): Promise<void> {
  const outPrefix = join(ATLAS_DIR, `inter-${variant.slot}`);
  const ttfPath = join(FONTS_DIR, variant.ttf);
  const charsetFile = join(ATLAS_DIR, `charset-basic-latin.txt`);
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
  // msdf-bmfont-xml ignores the -o filename for the JSON output (it
  // always writes `<font-face>.json`, see CLI help: "font filename
  // always set to font-face name"). Multiple variants that share the
  // same source TTF (regular+bold from InterVariable.ttf,
  // italic+bold-italic from InterVariable-Italic.ttf) therefore clobber
  // each other's JSON. Rename to the slot's canonical name and rewrite
  // the embedded `pages` reference so runtime fetch + texture load match.
  const ttfFaceName = basename(variant.ttf, '.ttf');
  const generatedJson = join(ATLAS_DIR, `${ttfFaceName}.json`);
  const targetJson = `${outPrefix}.json`;
  if (!existsSync(generatedJson)) return;
  const raw = JSON.parse(readFileSync(generatedJson, 'utf8')) as MsdfBmfontJson;
  raw.pages = [`inter-${variant.slot}.png`];
  writeFileSync(targetJson, JSON.stringify(raw, null, 2));
  if (generatedJson !== targetJson) unlinkSync(generatedJson);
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

mkdirSync(ATLAS_DIR, { recursive: true });
writeFileSync(join(ATLAS_DIR, 'charset-basic-latin.txt'), CHARSET);

for (const variant of VARIANTS) {
  await runOne(variant);
}
console.log(`[build-atlases] all ${VARIANTS.length} atlases generated in ${ATLAS_DIR}`);
