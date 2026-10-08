import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import {
  createFontLoader,
  loadCachedFonts,
  registerFont,
  isBundledFont,
} from '@repo/renderer';
const root = resolve(process.cwd(), '../..');
export function memorySourceHash(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}
const sha = memorySourceHash;
export async function seedMemoryDocument(
  document: WorkspaceDoc,
  pageId: string,
) {
  const page = document.getPage(pageId)!;
  const png = new Uint8Array(
    await readFile(
      resolve(root, 'packages/client/product/src/assets/img/bg.png'),
    ),
  );
  const font = new Uint8Array(
    await readFile(
      resolve(
        root,
        'packages/client/product/src/assets/fonts/InterVariable.ttf',
      ),
    ),
  );
  // Match the production bundled-font bootstrap's public registration options.
  // A cached binary alone has unknown subset coverage and requests metadata.
  await registerFont('Inter', font.slice().buffer, {
    weight: 400,
    italic: false,
    axes: { wght: 400 },
    bundled: true,
  });
  expect(isBundledFont('Inter', 400, false)).toBe(true);
  // Seed the real public loader/cache path with the bundled bytes at fetch I/O.
  // The Page's ordinary bootstrap can then take its cache-first path offline.
  const loader = createFontLoader({
    manifest: {
      version: 'memory-local-inter',
      entries: [
        {
          family: 'Inter',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'binary',
          urlTemplate: 'fixture://actual-inter.ttf',
          approxBytes: font.length,
        },
      ],
    },
    fetcher: async () => font.slice().buffer,
  });
  await loader.ensureFontLoaded('Inter', 400, false);
  await vi.waitFor(async () => {
    const cached = await loadCachedFonts();
    expect(
      cached.some(
        (entry) =>
          entry.family === 'Inter' &&
          entry.weight === 400 &&
          sha(new Uint8Array(entry.ttf)) === sha(font),
      ),
    ).toBe(true);
  });
  loader.destroy();
  document.addImage('memory-bitmap', png);
  document.addFont({
    id: 'memory-inter',
    family: 'Inter',
    weight: 400,
    italic: false,
    bytes: font,
  });
  const rect = createNode('rect', {
    transform: { x: 16, y: 16, width: 96, height: 96 },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          radius: 8,
          color: { r: 0, g: 0, b: 0, a: 0.4 },
          offset: { x: 0, y: 4 },
        },
      ],
    },
  });
  const text = createNode(
    'text',
    { transform: { x: 140, y: 16, width: 300, height: 80 } },
    {
      content: {
        textContent:
          'CRY-272 text payload — geometry remains explicitly unmeasured',
      },
    },
  );
  if (text.components.text) text.components.text.autoResize = 'fixed';
  const image = createNode('image', {
    transform: { x: 16, y: 140, width: 128, height: 128 },
    image: { src: 'memory-bitmap', fit: 'cover' },
  });
  await document.ephemeral(() =>
    page.sceneGraph.batchUpdate(() => {
      for (const node of [rect, text, image])
        page.sceneGraph.addNode(node, null);
    }),
  );
  return { page, rect, pngSha: sha(png), fontSha: sha(font) };
}
