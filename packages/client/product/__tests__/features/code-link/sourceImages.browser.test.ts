import { expect, it } from 'vitest';
import { baseNodeFromCrystalNode } from '@repo/crystal-format';
import { importSourceWebProject } from '@/features/code-link/application/importSourceWebProject';
import { createSourceImageResolver } from '@/features/code-link/application/sourceImages';
import type { WebSourceScreen } from '@repo/code-link/source-web';

function bitmap() {
  const canvas = document.createElement('canvas');
  canvas.width = 20;
  canvas.height = 10;
  const painter = canvas.getContext('2d')!;
  painter.fillStyle = '#263eaa';
  painter.fillRect(0, 0, 20, 10);
  return canvas;
}

it('imports local raster pixels as a Crystal image, using intrinsic dimensions for CSS sizing', async () => {
  const image = await new Promise<Blob>((resolve) =>
    bitmap().toBlob((blob) => resolve(blob!), 'image/png'),
  );
  const paths: string[] = [];
  const result = await importSourceWebProject({
    sources: new Map([
      [
        'index.html',
        '<img src="/cover.png" alt="Cover" style="width:60px;height:auto;object-fit:contain">',
      ],
    ]),
    readAsset: async (p) => {
      paths.push(p);
      return p === 'public/cover.png' ? image : undefined;
    },
    projectId: 'raster',
    name: 'Images',
  });
  expect(result.diagnostics).toEqual([]);
  expect(paths).toContain('public/cover.png');
  const crystal = [...result.pages[0]!.document.nodes.values()].find(
    (n) => n.type === 'image',
  )!;
  expect(crystal.attrs).toMatchObject({ name: 'Cover', w: 60, h: 30 });
  const converted = baseNodeFromCrystalNode(crystal);
  expect(converted.diagnostics).toEqual([]);
  expect(converted.node.components.image).toMatchObject({
    src: bitmap().toDataURL(),
    fit: 'contain',
  });
});

it('reads inline raster data without a folder grant and skips remote, malformed and escaping paths', async () => {
  const src = bitmap().toDataURL();
  const urls = [
    src,
    'https://unreachable.invalid/cover.png',
    '../../secret.png',
    'data:image/png;base64,' + btoa('<svg/>'),
  ];
  const issues: string[] = [];
  const paths: string[] = [];
  const screen: WebSourceScreen = {
    file: 'index.html',
    title: 'Images',
    styles: [],
    nodes: urls.map((url) => ({
      tag: 'img',
      attrs: { src: url },
      source: { file: 'index.html', start: 0, end: 10 },
    })),
  };
  const images = await createSourceImageResolver(
    new Map(),
    async (p) => {
      paths.push(p);
      return undefined;
    },
    (m) => issues.push(m),
  )(screen);
  expect(images.size).toBe(1);
  expect(images.get(screen.nodes[0]!)).toEqual({ src, width: 20, height: 10 });
  expect(issues).toHaveLength(3);
  expect(paths).toEqual([]);
});
