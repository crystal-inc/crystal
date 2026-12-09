import { describe, it, expect } from 'vitest';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import {
  createWarningCollector,
  type ImportWarning,
} from '@/features/figma-import/importWarnings';
import { treeNode } from './_fixtures';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';

/**
 * Run the real conversion with a live collector so these tests exercise the
 * whole threading path (converter → processNode → convertFigmaTree), not just an
 * isolated helper.
 */
function collectWarnings(nodes: FigmaTreeNode[]): ImportWarning[] {
  const collector = createWarningCollector();
  convertFigmaTree(nodes, [], new Map(), new Map(), collector.push);
  return collector.warnings;
}

describe('.fig lossy-import warnings — never silently drop', () => {
  it('emits nothing for a clean rectangle', () => {
    expect(collectWarnings([treeNode('RECTANGLE', 'Box')])).toEqual([]);
  });

  it('reports each skipped layer, including the one nested through two frames', () => {
    const warnings = collectWarnings([
      treeNode('CONNECTOR', 'Flow arrow'),
      treeNode('WIDGET', 'Embed'),
      treeNode('FRAME', 'Card', {}, [
        treeNode('FRAME', 'Inner', {}, [treeNode('CONNECTOR', 'nested arrow')]),
      ]),
    ]);

    expect(warnings).toHaveLength(3);
    expect(warnings).toEqual(
      expect.arrayContaining([
        {
          feature: 'Layer type',
          reason: expect.stringMatching(/Flow arrow.*CONNECTOR/),
        },
        {
          feature: 'Layer type',
          reason: expect.stringMatching(/Embed.*WIDGET/),
        },
        {
          feature: 'Layer type',
          reason: expect.stringMatching(/nested arrow.*CONNECTOR/),
        },
      ]),
    );
  });

  it('attaches separate blend, effect, fill and stroke losses to their surviving nodes', () => {
    const collector = createWarningCollector();
    const { nodes } = convertFigmaTree(
      [
        treeNode('RECTANGLE', 'Shaded', { blendMode: 'DISSOLVE' }),
        treeNode('RECTANGLE', 'Noisy', {
          effects: [{ type: 'NOISE', radius: 4 }],
        }),
        treeNode('RECTANGLE', 'Sticker', { fillPaints: [{ type: 'EMOJI' }] }),
        treeNode('RECTANGLE', 'Bordered', {
          strokePaints: [{ type: 'IMAGE' }],
          strokeWeight: 2,
        }),
      ],
      [],
      new Map(),
      new Map(),
      collector.push,
    );

    expect(collector.warnings).toHaveLength(4);
    expect(collector.warnings).toEqual(
      expect.arrayContaining([
        {
          nodeId: nodes.find((node) => node.name === 'Shaded')!.id,
          feature: 'Blend mode',
          reason: expect.stringContaining('DISSOLVE'),
        },
        {
          nodeId: nodes.find((node) => node.name === 'Noisy')!.id,
          feature: 'Effect',
          reason: expect.stringContaining('NOISE'),
        },
        {
          nodeId: nodes.find((node) => node.name === 'Sticker')!.id,
          feature: 'Emoji fill',
          reason: expect.any(String),
        },
        {
          nodeId: nodes.find((node) => node.name === 'Bordered')!.id,
          feature: 'Stroke',
          reason: expect.stringContaining('image'),
        },
      ]),
    );
  });

  it('reports substitution for the unavailable font while accepting lowercase inter', () => {
    const collector = createWarningCollector();
    const { nodes } = convertFigmaTree(
      [
        treeNode('TEXT', 'Unavailable', {
          textData: { characters: 'Hello' },
          fontSize: 16,
          fontName: {
            family: 'Totally Fake Face 9000',
            style: 'Regular',
            postscript: '',
          },
        }),
        treeNode('TEXT', 'Available', {
          textData: { characters: 'Hi' },
          fontName: { family: 'inter', style: 'Regular', postscript: '' },
        }),
      ],
      [],
      new Map(),
      new Map(),
      collector.push,
    );

    expect(nodes.find((node) => node.name === 'Available')?.type).toBe('text');
    expect(
      collector.warnings.filter(({ feature }) => feature === 'Font'),
    ).toEqual([
      {
        nodeId: nodes.find((node) => node.name === 'Unavailable')!.id,
        feature: 'Font',
        reason: expect.stringContaining('Totally Fake Face 9000'),
      },
    ]);
  });
});
