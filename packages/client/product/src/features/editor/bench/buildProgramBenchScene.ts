import { createNode } from '@repo/engine/nodes';
import type { ProgramRegistry } from '@repo/engine/programs';
import type { SceneGraph } from '@repo/engine/scene';
import { solidFill, type ProgramDefinition } from '@repo/paint';

/**
 * A fill program that reads the `time` builtin, so render-core treats every
 * occurrence as live and repaints it each frame it is visible.
 */
export const TIME_FILL_PROGRAM: ProgramDefinition = {
  id: 'bench-time-fill',
  name: 'Bench time fill',
  role: 'fill',
  source:
    'half4 main(float2 p) { float2 uv = p / size; ' +
    'return half4(half(uv.x), half(uv.y), half(0.5 + 0.5 * sin(time)), 1); }',
  inputs: [],
};

/** An effect program that reads `time`: its content is baked, then modulated. */
export const TIME_EFFECT_PROGRAM: ProgramDefinition = {
  id: 'bench-time-effect',
  name: 'Bench time effect',
  role: 'effect',
  source:
    'half4 main(float2 p) { half4 c = content.eval(p); ' +
    'return c * half(0.75 + 0.25 * sin(time)); }',
  inputs: [],
  bleed: 0,
};

const COLUMNS = 10;
const CELL = 90;
const SIZE = 80;
const ORIGIN = 40;

/**
 * The live-programs bench scene: `fillCount` rects whose only fill is
 * {@link TIME_FILL_PROGRAM}, in a 10-column grid, plus one solid rect carrying
 * {@link TIME_EFFECT_PROGRAM} below it. Both definitions are written to
 * `programs`. Every node sits inside a 1200 × 800 viewport at scale 1 for up to
 * 60 fills, so a script that does not move the camera sees all of them.
 * Deterministic: no randomness, fixed coordinates.
 */
export function buildProgramBenchScene(
  graph: SceneGraph,
  programs: ProgramRegistry,
  fillCount: number,
): void {
  programs.upsert(TIME_FILL_PROGRAM);
  programs.upsert(TIME_EFFECT_PROGRAM);
  graph.batchUpdate(() => {
    for (let i = 0; i < fillCount; i++) {
      graph.addNode(
        createNode('rect', {
          transform: {
            x: ORIGIN + (i % COLUMNS) * CELL,
            y: ORIGIN + Math.floor(i / COLUMNS) * CELL,
            width: SIZE,
            height: SIZE,
          },
          fills: {
            fills: [
              {
                paint: {
                  type: 'program',
                  programId: TIME_FILL_PROGRAM.id,
                  inputs: {},
                },
                opacity: 1,
                visible: true,
              },
            ],
          },
        }),
        null,
      );
    }
    graph.addNode(
      createNode('rect', {
        transform: {
          x: ORIGIN,
          y: ORIGIN + Math.ceil(fillCount / COLUMNS) * CELL,
          width: 2 * SIZE,
          height: SIZE,
        },
        fills: { fills: [solidFill({ r: 0.2, g: 0.5, b: 0.9, a: 1 })] },
        effects: {
          effects: [
            {
              type: 'program',
              programId: TIME_EFFECT_PROGRAM.id,
              inputs: {},
              visible: true,
            },
          ],
        },
      }),
      null,
    );
  });
}
