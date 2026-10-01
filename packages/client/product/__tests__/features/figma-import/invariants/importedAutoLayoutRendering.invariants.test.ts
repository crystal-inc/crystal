import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import { convertFigmaTreeToSourceIR } from '@/features/figma-import/convertToSourceIR';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import { treeNode } from '../_fixtures';

const layout = fc.record({
  direction: fc.constantFrom('HORIZONTAL', 'VERTICAL'),
  horizontal: fc.constantFrom('FIXED', 'HUG', 'FILL'),
  vertical: fc.constantFrom('FIXED', 'HUG', 'FILL'),
  width: fc.integer({ min: 20, max: 500 }),
  height: fc.integer({ min: 20, max: 500 }),
  wrap: fc.boolean(),
  hidden: fc.boolean(),
  absolute: fc.boolean(),
  legacy: fc.boolean(),
  grow: fc.boolean(),
  stretch: fc.boolean(),
  gap: fc.integer({ min: -5, max: 20 }),
  rotation: fc.constantFrom(0, 30, 90),
  bounded: fc.boolean(),
  automaticSpacing: fc.boolean(),
});

it.prop([fc.array(layout, { minLength: 1, maxLength: 5 })], {
  numRuns: 200,
})(
  'imports nested current/legacy auto layout into deterministic renderable geometry without changing the document',
  (specs) => {
    let subtree: FigmaTreeNode = treeNode('RECTANGLE', 'Leaf', {
      size: { x: 30, y: 20 },
    });
    for (const spec of [...specs].reverse()) {
      const radians = (spec.rotation * Math.PI) / 180;
      const sourceLayout = spec.legacy
        ? {
            stackMode: spec.direction,
            stackWidth: spec.horizontal === 'HUG' ? 'RESIZE_TO_FIT' : 'FIXED',
            stackHeight: spec.vertical === 'HUG' ? 'RESIZE_TO_FIT' : 'FIXED',
            stackChildPrimaryGrow: spec.grow ? 1 : 0,
            stackChildAlignSelf: spec.stretch ? 'STRETCH' : 'AUTO',
          }
        : {
            layoutMode: spec.direction,
            layoutSizingHorizontal: spec.horizontal,
            layoutSizingVertical: spec.vertical,
          };
      subtree = treeNode(
        'FRAME',
        'Nested layout',
        {
          ...sourceLayout,
          size: { x: spec.width, y: spec.height },
          transform: {
            m00: Math.cos(radians),
            m01: -Math.sin(radians),
            m02: 0,
            m10: Math.sin(radians),
            m11: Math.cos(radians),
            m12: 0,
          },
          visible: !spec.hidden,
          layoutPositioning: spec.absolute ? 'ABSOLUTE' : 'AUTO',
          layoutWrap:
            spec.direction === 'HORIZONTAL' && spec.wrap ? 'WRAP' : 'NO_WRAP',
          itemSpacing: spec.gap,
          primaryAxisAlignItems: spec.automaticSpacing
            ? 'SPACE_BETWEEN'
            : 'MIN',
          ...(spec.bounded
            ? { minWidth: 10, maxWidth: 250, minHeight: 10, maxHeight: 250 }
            : {}),
          paddingTop: 2,
          paddingBottom: 2,
          paddingLeft: 2,
          paddingRight: 2,
        },
        [subtree, treeNode('RECTANGLE', 'Sibling', { size: { x: 15, y: 10 } })],
      );
    }
    const ir = convertFigmaTreeToSourceIR(
      [treeNode('CANVAS', 'Generated page', {}, [subtree])],
      [],
      new Map(),
      new Map(),
    );
    const page = ir.pages[0]!;
    const graph = createStandaloneSceneGraph();
    for (const node of page.nodes) graph.addNode(node, node.parentId);
    const before = [...graph.getAllNodes().values()];
    const local = new LocalScene(graph);
    const serializer = new DeltaSerializerV2(graph, local);
    try {
      const first = serializer.serializeBulk();
      expect(serializer.serializeBulk()).toEqual(first);
      expect([...graph.getAllNodes().values()]).toEqual(before);
    } finally {
      serializer.dispose();
    }
  },
);
