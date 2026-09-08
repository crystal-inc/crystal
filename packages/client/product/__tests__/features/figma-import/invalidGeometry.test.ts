import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { convertFigmaTreeToSourceIR } from '@/features/figma-import/convertToSourceIR';
import { createWarningCollector } from '@/features/figma-import/importWarnings';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';
import { treeNode } from './_fixtures';

describe('.fig layers with invalid geometry', () => {
  it('imports the remaining pages when a nested boolean result has NaN geometry', async () => {
    // Reduced from a community file: an empty Union in its internal component
    // library has NaN in every matrix entry and both dimensions.
    const invalidUnion = treeNode('BOOLEAN_OPERATION', 'Union', {
      transform: {
        m00: NaN,
        m01: NaN,
        m02: NaN,
        m10: NaN,
        m11: NaN,
        m12: NaN,
      },
      size: { x: NaN, y: NaN },
      booleanOperation: 'UNION',
    });
    const ir = convertFigmaTreeToSourceIR(
      [
        treeNode('CANVAS', 'Components', {}, [
          treeNode('FRAME', 'Icon', {}, [
            invalidUnion,
            treeNode('RECTANGLE', 'Valid sibling'),
          ]),
        ]),
        treeNode('CANVAS', 'Screens', {}, [treeNode('RECTANGLE', 'Card')]),
      ],
      [],
      new Map(),
      new Map(),
    );

    expect(ir.pages.map((page) => page.meta.name)).toEqual([
      'Components',
      'Screens',
    ]);
    expect(ir.pages[0]!.nodes.map((node) => node.name)).toEqual([
      'Icon',
      'Valid sibling',
    ]);
    expect(ir.pages[1]!.nodes.map((node) => node.name)).toEqual(['Card']);
    expect(ir.warnings).toEqual([
      {
        feature: 'Geometry',
        reason: expect.stringMatching(/Union.*invalid.*skipped/i),
      },
    ]);

    const doc = await WorkspaceTesting.open({
      workspaceId: 'fig-invalid-geometry',
    });
    try {
      await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });
      expect(doc.getPages()).toHaveLength(2);
      for (const [index, page] of ir.pages.entries()) {
        for (const node of page.nodes) {
          const persisted = doc.getPages()[index]!.sceneGraph.getNode(node.id);
          expect(persisted?.name).toBe(node.name);
          expect(persisted?.parentId).toBe(node.parentId);
        }
      }
    } finally {
      await doc.destroy();
    }
  });

  it.each<{ name: string; geometry: Partial<FigmaNodeChange> }>([
    {
      name: 'infinite position',
      geometry: {
        transform: { m00: 1, m01: 0, m02: Infinity, m10: 0, m11: 1, m12: 0 },
      },
    },
    {
      name: 'invalid rotation',
      geometry: {
        transform: { m00: NaN, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      },
    },
    { name: 'invalid width', geometry: { size: { x: NaN, y: 100 } } },
    { name: 'infinite height', geometry: { size: { x: 100, y: -Infinity } } },
    { name: 'negative dimensions', geometry: { size: { x: -10, y: 100 } } },
  ])(
    'skips a root with $name and its subtree, retaining valid roots',
    ({ geometry }) => {
      const { warnings, push } = createWarningCollector();
      const { nodes, rootIds } = convertFigmaTree(
        [
          treeNode('FRAME', 'Broken frame', geometry, [
            treeNode('RECTANGLE', 'Child'),
          ]),
          treeNode('RECTANGLE', 'Valid root'),
        ],
        [],
        new Map(),
        new Map(),
        push,
      );

      expect(nodes.map((node) => node.name)).toEqual(['Valid root']);
      expect(nodes[0]!.parentId).toBeNull();
      expect(rootIds).toEqual([nodes[0]!.id]);
      expect(warnings).toEqual([
        {
          feature: 'Geometry',
          reason: expect.stringMatching(/Broken frame.*children.*skipped/i),
        },
      ]);
    },
  );
});
