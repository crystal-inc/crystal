import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  buildProgramBenchScene,
  TIME_EFFECT_PROGRAM,
  TIME_FILL_PROGRAM,
} from '@/features/editor/bench/buildProgramBenchScene';

const reads = (source: string, name: string) =>
  new RegExp(`\\b${name}\\b`).test(source);

describe('buildProgramBenchScene', () => {
  it('places N program fills and one program effect, with both definitions registered', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'program-bench' });
    try {
      const graph = doc.getPages()[0]!.sceneGraph;
      await doc.atomic('Build', () =>
        buildProgramBenchScene(graph, doc.programs, 50),
      );

      const nodes = [...graph.getAllNodes().values()];
      expect(nodes).toHaveLength(51);
      const fillUsers = nodes.filter((node) =>
        node.components.fills?.fills.some(
          (fill) =>
            fill.paint.type === 'program' &&
            fill.paint.programId === TIME_FILL_PROGRAM.id,
        ),
      );
      const effectUsers = nodes.filter((node) =>
        node.components.effects?.effects.some(
          (effect) =>
            effect.type === 'program' &&
            effect.programId === TIME_EFFECT_PROGRAM.id,
        ),
      );
      expect(fillUsers).toHaveLength(50);
      expect(effectUsers).toHaveLength(1);
      // Nothing may silently degrade to a plain fill: every fill node's ONLY
      // fill is the program paint, and the effect node's ONLY effect is the
      // program effect.
      const [effectNode] = effectUsers;
      for (const node of nodes) {
        if (node === effectNode) continue;
        expect(node.components.fills?.fills.map((f) => f.paint.type)).toEqual([
          'program',
        ]);
        expect(node.components.effects?.effects ?? []).toEqual([]);
      }
      expect(effectNode!.components.effects!.effects).toEqual([
        {
          type: 'program',
          programId: TIME_EFFECT_PROGRAM.id,
          inputs: {},
          visible: true,
          referenceId: expect.any(String),
        },
      ]);
      expect(doc.programs.list().map((def) => def.id)).toEqual(
        [TIME_EFFECT_PROGRAM.id, TIME_FILL_PROGRAM.id].sort(),
      );
      // Both read the `time` builtin, so render-core treats them as live.
      expect(reads(TIME_FILL_PROGRAM.source, 'time')).toBe(true);
      expect(reads(TIME_EFFECT_PROGRAM.source, 'time')).toBe(true);
    } finally {
      await doc.destroy();
    }
  });

  it('fits every user inside a 1200 × 800 viewport at scale 1', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'program-bench-fit',
    });
    try {
      const graph = doc.getPages()[0]!.sceneGraph;
      await doc.atomic('Build', () =>
        buildProgramBenchScene(graph, doc.programs, 50),
      );
      for (const node of graph.getAllNodes().values()) {
        const t = node.components.transform;
        expect(t.x).toBeGreaterThanOrEqual(0);
        expect(t.y).toBeGreaterThanOrEqual(0);
        expect(t.x + t.width).toBeLessThanOrEqual(1200);
        expect(t.y + t.height).toBeLessThanOrEqual(800);
      }
    } finally {
      await doc.destroy();
    }
  });
});
