import { describe, expect, it } from 'vitest';
import { convertFigmaTreeToSourceIR } from '@/features/figma-import/convertToSourceIR';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import { treeNode } from './_fixtures';

const canvas = (
  name: string,
  children: FigmaTreeNode[],
  internalOnly = false,
): FigmaTreeNode =>
  treeNode('CANVAS', name, internalOnly ? { internalOnly } : {}, children);

const convert = (canvases: FigmaTreeNode[]) =>
  convertFigmaTreeToSourceIR(canvases, [], new Map(), new Map());

const internalWarnings = (warnings: readonly { reason: string }[]) =>
  warnings.filter((warning) => warning.reason.includes('internal canvas'));

describe("Figma's internal canvas", () => {
  it('becomes the library page holding only its components', () => {
    const ir = convert([
      canvas('Page 1', [treeNode('FRAME', 'Hero')]),
      canvas(
        'Internal Only Canvas',
        [
          treeNode('SYMBOL', 'Button'),
          treeNode('BRUSH', 'Brush'),
          treeNode('TEXT', 'Style sample'),
        ],
        true,
      ),
    ]);
    expect(ir.pages.map((page) => page.meta)).toEqual([
      { name: 'Page 1' },
      { name: 'Internal Only Canvas', role: 'library' },
    ]);
    const library = ir.pages[1]!;
    const names = library.nodes.map((node) => node.name);
    expect(names).toContain('Button');
    expect(names).not.toContain('Brush');
    expect(names).not.toContain('Style sample');
    for (const id of library.rootIds) {
      const root = library.nodes.find((node) => node.id === id)!;
      expect(root.components.componentSet).toBeDefined();
    }
    expect(internalWarnings(ir.warnings)).toHaveLength(1);
  });

  it('adds no page when it holds no component', () => {
    const ir = convert([
      canvas('Page 1', [treeNode('FRAME', 'Hero')]),
      canvas('Internal Only Canvas', [treeNode('BRUSH', 'Brush')], true),
    ]);
    expect(ir.pages.map((page) => page.meta.name)).toEqual(['Page 1']);
    expect(internalWarnings(ir.warnings)).toHaveLength(1);
  });

  it('does not report slot content, which its instance imports', () => {
    const ir = convert([
      canvas('Page 1', [treeNode('FRAME', 'Hero')]),
      canvas(
        'Internal Only Canvas',
        [treeNode('FRAME', 'Slot', { isSlotContent: true })],
        true,
      ),
    ]);
    expect(ir.pages.map((page) => page.meta.name)).toEqual(['Page 1']);
    expect(internalWarnings(ir.warnings)).toEqual([]);
  });

  it('keeps an ordinary canvas named like it a user page', () => {
    const ir = convert([
      canvas('Internal Only Canvas', [treeNode('FRAME', 'Hero')]),
    ]);
    expect(ir.pages.map((page) => page.meta)).toEqual([
      { name: 'Internal Only Canvas' },
    ]);
  });
});
