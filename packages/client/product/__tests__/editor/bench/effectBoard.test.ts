import { expect, it } from 'vitest';
import { NODE_TYPES } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { BLEND_MODES, EFFECT_TYPES } from '@repo/paint';
import {
  addModernBoard,
  addModernLibrary,
} from '@/features/editor/bench/modern/sceneNodes';
import {
  addEffectCharts,
  EFFECT_SCENE_BOARDS,
} from '@/features/e2e-fixtures/perf/effectBoard';

it('covers the node and effect catalogs and adds 100 layered marks per board', () => {
  const graph = createStandaloneSceneGraph();
  try {
    graph.batchUpdate(() => {
      addModernLibrary(graph);
      addModernBoard(graph, 0, ['photo']);
      addEffectCharts(graph, 0, ['photo']);
    });
    const nodes = [...graph.getAllNodes().values()];
    expect(new Set(nodes.map((node) => node.type))).toEqual(
      new Set(NODE_TYPES),
    );
    const marks = nodes.filter((node) => node.id.includes('-mark-'));
    expect(marks).toHaveLength(100);
    expect(
      new Set(marks.map((mark) => mark.components.appearance.blendMode)),
    ).toEqual(new Set(BLEND_MODES));
    expect(
      nodes.filter((node) =>
        node.components.path?.subPaths.some(
          (path) =>
            path.vertices.length > 40 &&
            path.vertices.some((vertex) => vertex.handleOut),
        ),
      ),
    ).toHaveLength(14);
    expect(
      new Set(
        marks.flatMap((mark) =>
          mark.components.fills!.fills.map(({ paint }) => paint.type),
        ),
      ),
    ).toEqual(
      new Set([
        'solid',
        'linear-gradient',
        'radial-gradient',
        'angular-gradient',
        'diamond-gradient',
        'program',
        'image',
      ]),
    );
    expect(marks.length * EFFECT_SCENE_BOARDS['effects-10k']).toBe(10_000);
    expect(marks.length * EFFECT_SCENE_BOARDS['effects-200k']).toBe(200_000);
    expect(
      marks.every(
        (mark) =>
          mark.components.fills?.fills.length === 2 &&
          mark.components.effects?.effects.length === 3,
      ),
    ).toBe(true);
    expect(
      new Set(
        marks.flatMap((mark) =>
          mark.components.effects!.effects.map((effect) => effect.type),
        ),
      ),
    ).toEqual(new Set([...EFFECT_TYPES, 'program']));
    expect(nodes.find((node) => node.type === 'slice')?.parentId).toBeNull();
  } finally {
    graph.destroy();
  }
});
