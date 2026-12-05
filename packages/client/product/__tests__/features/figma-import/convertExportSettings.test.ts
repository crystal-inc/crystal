import { expect, it, vi } from 'vitest';
import { convertExportSettings } from '@/features/figma-import/convertExportSettings';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { treeNode } from './_fixtures';

it('imports clean export presets in order and attaches them only to the authored layer', () => {
  const rect = treeNode('RECTANGLE', 'Icon', {
    exportSettings: [
      {
        imageType: 'PNG',
        suffix: '@2x',
        constraint: { type: 'CONTENT_SCALE', value: 2 },
      },
      { imageType: 'JPG' },
      { imageType: 'JPEG' },
      { imageType: 'SVG', suffix: '', contentsOnly: true },
      { imageType: 'PDF' },
      {},
    ],
  });
  const cleanScaleOnly = vi.fn();
  expect(
    convertExportSettings(
      {
        exportSettings: [
          { imageType: 'PNG', constraint: { type: 'CONTENT_SCALE', value: 2 } },
        ],
      },
      cleanScaleOnly,
    ),
  ).toEqual([{ format: 'png', scale: 2, suffix: '' }]);
  expect(cleanScaleOnly).not.toHaveBeenCalled();
  expect(convertExportSettings({})).toEqual([]);
  expect(convertExportSettings({ exportSettings: [] })).toEqual([]);

  const push = vi.fn();
  const { nodes } = convertFigmaTree(
    [rect, treeNode('RECTANGLE', 'Plain')],
    [],
    new Map(),
    new Map(),
    push,
  );
  const icon = nodes.find(({ name }) => name === 'Icon');
  const plain = nodes.find(({ name }) => name === 'Plain');
  expect(icon?.type).toBe('rect');
  expect(icon?.components.exportSettings?.settings).toEqual([
    { format: 'png', scale: 2, suffix: '@2x' },
    { format: 'jpg', scale: 1, suffix: '' },
    { format: 'jpg', scale: 1, suffix: '' },
    { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    { format: 'pdf', scale: 1, suffix: '' },
    { format: 'png', scale: 1, suffix: '' },
  ]);
  expect(plain?.type).toBe('rect');
  expect(plain?.components.exportSettings).toBeUndefined();
  expect(push).not.toHaveBeenCalled();
});

it('drops an unsupported format and reports each viewport or legacy SVG normalization', () => {
  const push = vi.fn();
  const result = convertExportSettings(
    {
      exportSettings: [
        { imageType: 'PNG', constraint: { type: 'CONTENT_WIDTH', value: 512 } },
        { imageType: 'WEBP' },
        {
          imageType: 'PNG',
          constraint: { type: 'CONTENT_HEIGHT', value: 256 },
        },
        { imageType: 'SVG', constraint: { type: 'CONTENT_SCALE', value: 3 } },
      ],
    },
    push,
  );
  expect(result).toEqual([
    { format: 'png', scale: 1, suffix: '' },
    { format: 'png', scale: 1, suffix: '' },
    { format: 'svg', scale: 1, suffix: '' },
  ]);
  expect(push.mock.calls).toEqual([
    ['Export', expect.stringContaining('width')],
    ['Export', expect.stringContaining('WEBP')],
    ['Export', expect.stringContaining('height')],
    ['Export', expect.stringContaining('SVG')],
  ]);
});
