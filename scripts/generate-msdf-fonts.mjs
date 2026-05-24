import { AssetPack } from '@assetpack/core';
import { msdfFont } from '@assetpack/core/webfont';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

const SRC = resolve(repoRoot, 'apps/web/src/assets/fonts/msdf-sources');
const OUT = resolve(repoRoot, 'apps/web/src/assets/fonts/msdf');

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
