import { verifyCanvasAnimationRender } from './verifyCanvasAnimationRender';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  canvasAnimationFingerprint,
  exportCanvasAnimations,
  validateCanvasAnimationCatalog,
  type CanvasAnimationCatalogExport,
} from './exportCanvasAnimations';

const root = new URL('../../src/features/agent/ui/', import.meta.url);
const destination = fileURLToPath(new URL('canvas-animation-assets/', root));
const input = {
  css: await readFile(new URL('AgentCanvasOverlay.css', root), 'utf8'),
  motionModule: await readFile(new URL('agentCanvasMotion.ts', root), 'utf8'),
};
const mode = process.argv[2];
const started = performance.now();
if (!['--write', '--check', '--verify-render'].includes(mode)) {
  throw new Error('Usage: generate.ts --write | --check | --verify-render');
}
if (mode === '--write') {
  const exported = await exportCanvasAnimations(input);
  const verification = await verifyCanvasAnimationRender(input, exported);
  // Publish content-addressed image files first, then atomically replace the manifest.
  // A failure before the final rename leaves every old reference valid.
  await mkdir(destination, { recursive: true });
  const temporary = await mkdtemp(join(destination, '.export-'));
  try {
    for (const [name, bytes] of exported.files)
      await writeFile(join(temporary, name), bytes);
    await writeFile(
      join(temporary, 'manifest.json'),
      JSON.stringify(exported.catalog) + '\n',
    );
    for (const name of exported.files.keys())
      await rename(join(temporary, name), join(destination, name));
    await rename(
      join(temporary, 'manifest.json'),
      join(destination, 'manifest.json'),
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  const bytes = [...exported.files.values()].reduce(
    (sum, file) => sum + file.byteLength,
    0,
  );
  const largest = exported.catalog.images.reduce((a, b) =>
    a.width * a.height > b.width * b.height ? a : b,
  );
  console.log(
    JSON.stringify({
      mode,
      pngBytes: bytes,
      verification,
      largestTexture: `${largest.width}x${largest.height}`,
      elapsedMs: Math.round(performance.now() - started),
    }),
  );
} else {
  const catalog = JSON.parse(
    await readFile(join(destination, 'manifest.json'), 'utf8'),
  );
  validateCanvasAnimationCatalog(catalog);
  if (catalog.sourceFingerprint !== canvasAnimationFingerprint(input))
    throw new Error(
      'Canvas animation sources are stale; run pnpm --filter @repo/product canvas-animations:generate',
    );
  if (mode === '--verify-render') {
    const files = new Map<string, Uint8Array>();
    for (const image of catalog.images)
      files.set(image.src, await readFile(join(destination, image.src)));
    const exported: CanvasAnimationCatalogExport = { catalog, files };
    console.log(
      JSON.stringify(await verifyCanvasAnimationRender(input, exported)),
    );
  }
  console.log(
    JSON.stringify({
      mode,
      elapsedMs: Math.round(performance.now() - started),
    }),
  );
}
