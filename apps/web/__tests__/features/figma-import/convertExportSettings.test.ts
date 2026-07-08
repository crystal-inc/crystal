import { describe, it, expect } from 'vitest';
import { convertExportSettings } from '@/features/figma-import/convertExportSettings';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { treeNode } from './_fixtures';

describe('convertExportSettings', () => {
  it('returns [] when the node carries no export settings', () => {
    expect(convertExportSettings({})).toEqual([]);
    expect(convertExportSettings({ exportSettings: [] })).toEqual([]);
  });

  it('maps a PNG @2x scale export', () => {
    expect(
      convertExportSettings({
        exportSettings: [
          { imageType: 'PNG', suffix: '@2x', constraint: { type: 'CONTENT_SCALE', value: 2 } },
        ],
      }),
    ).toEqual([{ format: 'png', scale: 2, suffix: '@2x' }]);
  });

  it('maps every format (PNG/JPG/SVG/PDF) and tolerates the JPEG alias', () => {
    const out = convertExportSettings({
      exportSettings: [
        { imageType: 'JPG' },
        { imageType: 'JPEG' },
        { imageType: 'SVG' },
        { imageType: 'PDF' },
      ],
    });
    expect(out.map((s) => s.format)).toEqual(['jpg', 'jpg', 'svg', 'pdf']);
  });

  it('defaults format to PNG, scale to 1, suffix to "" when constraint/fields are absent', () => {
    expect(convertExportSettings({ exportSettings: [{}] })).toEqual([
      { format: 'png', scale: 1, suffix: '' },
    ]);
  });

  it('normalizes WIDTH / HEIGHT constraints to scale 1 (lossy — no scalar equivalent)', () => {
    const out = convertExportSettings({
      exportSettings: [
        { imageType: 'PNG', constraint: { type: 'CONTENT_WIDTH', value: 512 } },
        { imageType: 'PNG', constraint: { type: 'CONTENT_HEIGHT', value: 256 } },
      ],
    });
    expect(out.map((s) => s.scale)).toEqual([1, 1]);
  });

  it('carries contentsOnly when present', () => {
    expect(
      convertExportSettings({ exportSettings: [{ imageType: 'SVG', contentsOnly: true }] })[0],
    ).toEqual({ format: 'svg', scale: 1, suffix: '', contentsOnly: true });
  });

  it('skips entries whose format has no engine equivalent', () => {
    expect(convertExportSettings({ exportSettings: [{ imageType: 'WEBP' }] })).toEqual([]);
  });
});

describe('convertExportSettings — node routing', () => {
  it('attaches an exportSettings component to a rectangle marked for export', () => {
    const rect = treeNode('RECTANGLE', 'Icon', {
      exportSettings: [
        { imageType: 'PNG', suffix: '@2x', constraint: { type: 'CONTENT_SCALE', value: 2 } },
        { imageType: 'SVG', suffix: '', contentsOnly: true },
      ],
    });

    const { nodes } = convertFigmaTree([rect], [], new Map());
    const node = nodes.find((n) => n.type === 'rect');
    expect(node?.components.exportSettings?.settings).toEqual([
      { format: 'png', scale: 2, suffix: '@2x' },
      { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    ]);
  });

  it('leaves exportSettings undefined on a node without export settings', () => {
    const rect = treeNode('RECTANGLE', 'Plain');
    const { nodes } = convertFigmaTree([rect], [], new Map());
    expect(nodes.find((n) => n.type === 'rect')?.components.exportSettings).toBeUndefined();
  });
});
