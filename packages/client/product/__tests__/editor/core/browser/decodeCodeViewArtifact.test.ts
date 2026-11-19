import { readPlainText } from '@repo/engine/nodes';
import { expect, it } from 'vitest';
import { decodeCodeViewArtifact } from '@/features/editor/core/browser/decodeCodeViewArtifact';

const IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==';

it('keeps exported SVG text, vectors, hierarchy and embedded asset bytes editable', async () => {
  const result = await decodeCodeViewArtifact(
    {
      format: 'svg',
      content: `<svg width="320" height="640" viewBox="0 0 320 640">
      <g><rect x="16" y="24" width="288" height="90" fill="#dedede"/>
      <text x="24" y="64">Account settings</text>
      <image href="${IMAGE}" x="20" y="90" width="20" height="20"/></g>
    </svg>`,
    },
    'Settings',
  );

  if (!result.ok) throw new Error(result.message);
  const [page] = result.ir.pages;
  expect(page?.nodes[0]).toMatchObject({
    name: 'Settings',
    parentId: null,
    components: { transform: { width: 320, height: 640 } },
  });
  const parents = new Set<string>();
  for (const node of page!.nodes) {
    if (node.parentId) expect(parents.has(node.parentId)).toBe(true);
    expect(node).not.toHaveProperty('_children');
    parents.add(node.id);
  }
  const text = page!.nodes.find((node) => node.type === 'text')?.components
    .text;
  expect(text && readPlainText(text.doc)).toBe('Account settings');
  expect(page!.nodes.some((node) => node.type === 'path')).toBe(true);
  expect(page!.imageNodeAssets.size).toBe(1);
  expect(result.ir.assets.size).toBe(1);
});

it('reports unsupported features and omits external image references', async () => {
  const result = await decodeCodeViewArtifact(
    {
      format: 'svg',
      content: `<svg width="80" height="80"><circle cx="40" cy="40" r="30"/>
      <animate attributeName="opacity" from="0" to="1"/>
      <image href="https://example.com/icon.png" width="10" height="10"/></svg>`,
    },
    'Warnings',
  );

  if (!result.ok) throw new Error(result.message);
  expect(result.warnings).toEqual([
    expect.stringContaining('animate'),
    expect.stringContaining('Embed the original image'),
  ]);
  expect(result.ir.pages[0]?.nodes.some((node) => node.type === 'image')).toBe(
    false,
  );
  expect(result.ir.assets.size).toBe(0);
});

it('accepts a renderer-independent layer tree without a browser session', async () => {
  const common = { name: 'Panel', opacity: 1, fills: [], cornerRadius: 0 };
  const result = await decodeCodeViewArtifact(
    {
      format: 'layers',
      content: JSON.stringify({
        assets: [],
        root: {
          ...common,
          kind: 'frame',
          rect: { x: 0, y: 0, width: 200, height: 180 },
          children: [
            {
              ...common,
              name: 'Toggle',
              kind: 'rect',
              rect: { x: 12, y: 8, width: 40, height: 16 },
            },
          ],
        },
      }),
    },
    'Native panel',
  );

  if (!result.ok) throw new Error(result.message);
  expect(
    result.ir.pages[0]?.nodes.map(({ type, name }) => [type, name]),
  ).toEqual([
    ['frame', 'Native panel'],
    ['rect', 'Toggle'],
  ]);
});

it('rejects image-only SVG and malformed exports', async () => {
  await expect(
    decodeCodeViewArtifact(
      {
        format: 'svg',
        content: `<svg width="320" height="640"><image href="${IMAGE}" width="320" height="640"/></svg>`,
      },
      'Flattened view',
    ),
  ).resolves.toEqual({
    ok: false,
    message: expect.stringContaining('no editable view content'),
  });
  await expect(
    decodeCodeViewArtifact(
      {
        format: 'layers',
        content: 'invalid JSON',
      },
      'Malformed',
    ),
  ).resolves.toMatchObject({ ok: false });
});
