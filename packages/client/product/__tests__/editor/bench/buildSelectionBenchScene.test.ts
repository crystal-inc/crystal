import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { buildSelectionBenchScene } from '@/features/editor/bench/buildSelectionBenchScene';

describe('buildSelectionBenchScene', () => {
  it.each(['mixed', 'plain', 'auto-layout', 'instances'] as const)(
    'builds exactly 1,000 nodes for %s',
    (profile) => {
      const graph = createStandaloneSceneGraph();
      try {
        const selection = buildSelectionBenchScene(graph, profile, 1000);
        expect(graph.getAllNodes().size).toBe(1000);
        expect(selection.smallSelectionIds).toHaveLength(
          profile === 'mixed' ? 5 : 1,
        );
        expect(selection.allSelectionIds.length).toBeGreaterThan(0);
        expect(graph.getNode(selection.smallSelectionIds[0]!)).toBeDefined();
      } finally {
        graph.destroy();
      }
    },
  );

  it('mixes free frames, both auto-layout directions, text, shapes, images and instances', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const selection = buildSelectionBenchScene(graph, 'mixed', 203);
      const nodes = [...graph.getAllNodes().values()];
      expect(nodes).toHaveLength(203);
      expect(selection.allSelectionIds).toHaveLength(184);
      expect(
        nodes.filter((n) => n.components.children?.flexLayout),
      ).toHaveLength(4);
      expect(
        new Set(
          nodes.flatMap((n) =>
            n.components.children?.flexLayout
              ? [n.components.children.flexLayout.direction]
              : [],
          ),
        ),
      ).toEqual(new Set(['horizontal', 'vertical']));
      expect(nodes.filter((n) => n.components.text)).toHaveLength(40);
      expect(nodes.filter((n) => n.components.image)).toHaveLength(14);
      expect(nodes.filter((n) => n.components.instance)).toHaveLength(2);
      expect(new Set(nodes.map((n) => n.type))).toEqual(
        new Set([
          'frame',
          'group',
          'rect',
          'ellipse',
          'polygon',
          'star',
          'text',
          'line',
          'arrow',
          'image',
          'path',
        ]),
      );
      const group = nodes.find((n) => n.type === 'group')!;
      expect(graph.getChildIds(group.id)).toHaveLength(1);
      expect(
        nodes.some(
          (n) =>
            n.type === 'frame' &&
            !n.components.children?.flexLayout &&
            graph.getChildIds(n.id).length === 2,
        ),
      ).toBe(true);
    } finally {
      graph.destroy();
    }
  });

  it('uses stable identities and geometry across builds', () => {
    const a = createStandaloneSceneGraph(),
      b = createStandaloneSceneGraph();
    try {
      expect(buildSelectionBenchScene(a, 'mixed', 203)).toEqual(
        buildSelectionBenchScene(b, 'mixed', 203),
      );
      const geometry = (graph: typeof a) =>
        [...graph.getAllNodes().values()].map((n) => ({
          id: n.id,
          parent: n.parentId,
          transform: n.components.transform,
        }));
      expect(geometry(a)).toEqual(geometry(b));
    } finally {
      a.destroy();
      b.destroy();
    }
  });

  it('builds the large mix at exactly 10,000 actual nodes', () => {
    const graph = createStandaloneSceneGraph();
    try {
      const selection = buildSelectionBenchScene(graph, 'mixed', 10000);
      expect(graph.getAllNodes().size).toBe(10000);
      const counts = new Map<string, number>();
      for (const node of graph.getAllNodes().values()) {
        counts.set(node.type, (counts.get(node.type) ?? 0) + 1);
      }
      expect(Object.fromEntries(counts)).toEqual({
        frame: 2202,
        rect: 2201,
        text: 2000,
        ellipse: 1000,
        path: 1000,
        image: 700,
        line: 497,
        group: 100,
        polygon: 100,
        star: 100,
        arrow: 100,
      });
      expect(selection.allSelectionIds).toHaveLength(9197);
      expect(
        [...graph.getAllNodes().values()].filter(
          (n) => n.components.children?.flexLayout,
        ),
      ).toHaveLength(200);
    } finally {
      graph.destroy();
    }
  }, 30000);

  it('rejects profiles whose budget cannot contain a complete layout tile', () => {
    const graph = createStandaloneSceneGraph();
    try {
      expect(() =>
        buildSelectionBenchScene(graph, 'auto-layout', 1001),
      ).toThrow(/multiple of 4/);
    } finally {
      graph.destroy();
    }
  });
});
