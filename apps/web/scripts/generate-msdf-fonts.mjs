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

const pack = new AssetPack({
  entry: SRC,
  output: OUT,
  pipes: [
    msdfFont({
      font: {
        fontSize: 64,
        distanceRange: 4,
      },
    }),
  ],
});
await pack.run();
console.log('MSDF fonts generated.');
