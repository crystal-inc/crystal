import { expect, it, vi } from 'vitest';
import { CODE_LINK_LIMITS } from '@repo/api-contracts';
import {
  assertProjectFolderName,
  browserProjectFolder,
} from '@/features/code-link/application/browserProjectFolder';

function file(path: string, text: string, size = text.length) {
  const value = new File([text], path.split('/').at(-1)!);
  Object.defineProperties(value, {
    webkitRelativePath: { value: path },
    size: { value: size },
  });
  const read = vi.spyOn(value, 'text');
  return { value, read };
}

it('reads a selected directory as bounded project-relative source text and never reads excluded entries', async () => {
  const index = file('shop/index.html', '<main>Shop</main>');
  const ignored = [
    file('shop/node_modules/a/src.ts', 'dependency'),
    file('shop/.git/a.ts', 'private'),
    file('shop/dist/app.js', 'generated'),
    file('shop/package-lock.json', '{}'),
    file('shop/img.png', 'binary'),
    file('shop/large.ts', 'oversized', CODE_LINK_LIMITS.fileBytes + 1),
  ];
  const folder = browserProjectFolder(
    [index, ...ignored].map((entry) => entry.value),
  );
  expect(folder.name).toBe('shop');
  expect(await folder.readSources()).toEqual({
    sources: new Map([['index.html', '<main>Shop</main>']]),
    truncated: true,
    readAsset: expect.any(Function),
  });
  for (const entry of ignored) expect(entry.read).not.toHaveBeenCalled();
  expect(await folder.readFile('index.html')).toBe('<main>Shop</main>');
  expect(await folder.readFile('../shop/index.html')).toBeUndefined();
});

it('provides local raster files only on demand and excludes ignored folders and traversal', async () => {
  const image = file('shop/public/card.webp', 'encoded bytes');
  const ignored = file('shop/node_modules/dep/logo.png', 'ignore');
  const { readAsset, sources } = await browserProjectFolder([
    image.value,
    ignored.value,
  ]).readSources();
  expect(sources.size).toBe(0);
  expect(await readAsset?.('public/card.webp')).toBe(image.value);
  expect(await readAsset?.('node_modules/dep/logo.png')).toBeUndefined();
  expect(await readAsset?.('../shop/public/card.webp')).toBeUndefined();
  expect(image.read).not.toHaveBeenCalled();
});

it('requires the original root name when reselecting a folder', () => {
  const selected = browserProjectFolder([
    file('different/App.tsx', '<main/>').value,
  ]);
  expect(() => assertProjectFolderName(selected, 'shop')).toThrow(
    'original project folder',
  );
});

it('keeps the routed application available when earlier catalogs exhaust the source budget', async () => {
  const catalogs = Array.from({ length: 8 }, (_, index) =>
    file(
      `shop/catalog/example-${index}.html`,
      '<pre>sample</pre>',
      CODE_LINK_LIMITS.fileBytes,
    ),
  );
  const route = file('shop/src/routes/index.tsx', 'export const Route = {}');
  const shell = file('shop/package.json', '{}');
  const inputs = [...catalogs, route, shell].map(({ value }) => value);
  for (const selection of [inputs, [...inputs].reverse()]) {
    const { sources, truncated } =
      await browserProjectFolder(selection).readSources();
    expect(truncated).toBe(true);
    expect(sources.has('src/routes/index.tsx')).toBe(true);
    expect(sources.has('package.json')).toBe(true);
    expect(sources.size).toBe(9);
  }
});
