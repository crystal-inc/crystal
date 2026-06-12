import {
  createNode,
  buildTextDocFragment,
  type PathVertex,
  type TextComponent,
} from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { solidFill, type Effect, type Stroke } from '@repo/paint';

/**
 * Deterministic benchmark scenes (S1–S5) for the renderer perf baseline.
 *
 * Each scene is built on a LIVE engine `SceneGraph` via `graph.addNode(createNode(...))`,
 * with all randomness sourced from a seeded LCG so a scene is byte-for-byte
 * repeatable across runs. The builders are pure loops — no `Math.random`, no
 * time, no I/O — so two graphs built with the same scene id are structurally
 * identical (same transforms, same fills, same effects).
 *
 * The scenes scale up to stress different rendering costs:
 *  - S1/S2 — mixed content (solid + gradient rects, text, nested frames) plus
 *            a fixed all-kinds showcase row below the grid (ellipse / line /
 *            arrow / path / section) for the renderer-v2 visual smoke (B.7)
 *  - S3    — a flood of solid rects in a grid (fill batching)
 *  - S4    — text-heavy (glyph layout + atlas)
 *  - S5    — effect-heavy (shadow / blur filter passes)
 */
export type BenchSceneId = 'mixed-1k' | 'mixed-10k' | 'rects-50k' | 'text-5k' | 'effects-2k';

/** 32-bit linear congruential generator → [0, 1] (1.0 only when s === 0xffffffff). Numerical-Recipes constants. */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 0xffffffff);
}

const GRID = 40;
function place(i: number) {
  return { x: (i % GRID) * 140, y: Math.floor(i / GRID) * 140, width: 100, height: 100 };
}

const FONT_SIZES = [12, 16, 24, 32] as const;

/** Three-line paragraph spec for `buildTextDocFragment`, font-size cycling over FONT_SIZES. */
function threeLineParagraphSpec(i: number) {
  const size = FONT_SIZES[i % FONT_SIZES.length];
  const marks = [{ type: 'fontSize', attrs: { value: size, variableRef: null } }];
  return [0, 1, 2].map((line) => ({ runs: [{ text: `Lorem ipsum dolor ${i}-${line}`, marks }] }));
}

/**
 * A complete, valid `TextComponent` (the `text` init is FULL-REPLACE, so every
 * field must be present). Mirrors the engine's text-component shape; the caller
 * supplies the `doc` fragment.
 */
function textComponent(doc: TextComponent['doc']): TextComponent {
  return {
    autoResize: 'fixed',
    verticalAlign: 'top',
    textTruncation: 'none',
    maxLines: null,
    leadingTrim: 'none',
    hangingPunctuation: false,
    hangingList: false,
    doc,
  };
}

/** Fixed-coordinate straight path vertex (no bezier handles). */
function straightVertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'straight' };
}

function solidStroke(color: { r: number; g: number; b: number; a: number }, width: number): Stroke {
  return { paint: { type: 'solid', color }, width, opacity: 1, position: 'center', visible: true };
}

/**
 * B.7 all-kinds visual smoke: one node of every kind the S1 grid roll doesn't
 * produce (ellipse / line / arrow / path / section), appended as a FIXED
 * "kind showcase row" below the grid. Deterministic by construction — fixed
 * coordinates and colors, no LCG draws — so the grid portion of the scene is
 * byte-for-byte identical to the pre-B.7 build (the rolls consume the same
 * rnd() sequence).
 */
function appendKindShowcaseRow(graph: SceneGraph, count: number): void {
  const y = Math.ceil(count / GRID) * 140 + 40;

  // Ellipse with a left→right red→blue linear gradient fill.
  graph.addNode(
    createNode('ellipse', {
      transform: { x: 0, y, width: 100, height: 100 },
      fills: {
        fills: [
          {
            paint: {
              type: 'linear-gradient',
              angle: 0,
              stops: [
                { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
              ],
            },
            opacity: 1,
            visible: true,
          },
        ],
      },
    }),
    null,
  );

  // 3-point bent polyline with a solid stroke.
  graph.addNode(
    createNode('line', {
      transform: { x: 140, y, width: 100, height: 50 },
      points: { points: [[0, 0], [50, 50], [100, 0]] },
      strokes: { strokes: [solidStroke({ r: 0.2, g: 0.2, b: 0.2, a: 1 }, 4)] },
    }),
    null,
  );

  // Arrow with BOTH head kinds: arrow wings at the start, a circle dot at the
  // end (circle arrowheads are NEW in v2 — matrix §11 re-baseline).
  graph.addNode(
    createNode('arrow', {
      transform: { x: 280, y: y + 25, width: 100, height: 0 },
      points: { points: [[0, 0], [100, 0]] },
      arrowheads: { startArrowhead: 'arrow', endArrowhead: 'circle' },
      strokes: { strokes: [solidStroke({ r: 0.85, g: 0.2, b: 0.2, a: 1 }, 4)] },
    }),
    null,
  );

  // Two-subpath even-odd path: outer 100×100 square + inner 25..75 square →
  // the inner region is a HOLE (ring).
  graph.addNode(
    createNode('path', {
      transform: { x: 420, y, width: 100, height: 100 },
      fills: { fills: [solidFill({ r: 0.2, g: 0.5, b: 0.9, a: 1 })] },
      strokes: { strokes: [] },
      path: {
        fillRule: 'evenodd',
        subPaths: [
          {
            closed: true,
            vertices: [
              straightVertex(0, 0),
              straightVertex(100, 0),
              straightVertex(100, 100),
              straightVertex(0, 100),
            ],
          },
          {
            closed: true,
            vertices: [
              straightVertex(25, 25),
              straightVertex(75, 25),
              straightVertex(75, 75),
              straightVertex(25, 75),
            ],
          },
        ],
      },
    }),
    null,
  );

  // Section (non-clipping container) with one child rect sticking out past
  // its right edge — pins "section never clips" visually.
  const section = createNode('section', {
    transform: { x: 560, y, width: 160, height: 120 },
  });
  graph.addNode(section, null);
  graph.addNode(
    createNode('rect', {
      transform: { x: 120, y: 40, width: 80, height: 40 },
      fills: { fills: [solidFill({ r: 0.9, g: 0.6, b: 0.1, a: 1 })] },
    }),
    section.id,
  );
}

function buildMixed(graph: SceneGraph, count: number, seed = 1): void {
  const rnd = lcg(seed);
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const t = place(i);
      const roll = i % 20; // 14 solid, 3 gradient, 2 text, 1 frame
      if (roll < 14) {
        graph.addNode(
          createNode('rect', {
            transform: t,
            fills: { fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })] },
          }),
          null,
        );
      } else if (roll < 17) {
        graph.addNode(
          createNode('rect', {
            transform: t,
            fills: {
              fills: [
                {
                  paint: {
                    type: 'linear-gradient',
                    angle: 45,
                    stops: [
                      { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
                      { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
                    ],
                  },
                  opacity: 1,
                  visible: true,
                },
              ],
            },
          }),
          null,
        );
      } else if (roll < 19) {
        graph.addNode(
          createNode('text', {
            transform: { ...t, height: 60 },
            text: textComponent(buildTextDocFragment(threeLineParagraphSpec(i))),
          }),
          null,
        );
      } else {
        const frame = createNode('frame', { transform: { ...t, width: 120, height: 120 } });
        graph.addNode(frame, null);
        for (let c = 0; c < 10; c++) {
          graph.addNode(
            createNode('rect', {
              transform: { x: (c % 5) * 22, y: Math.floor(c / 5) * 22, width: 20, height: 20 },
            }),
            frame.id,
          );
        }
      }
    }
    appendKindShowcaseRow(graph, count);
  });
}

function buildRects(graph: SceneGraph, count: number, seed = 2): void {
  const rnd = lcg(seed);
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      graph.addNode(
        createNode('rect', {
          transform: place(i),
          fills: { fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })] },
        }),
        null,
      );
    }
  });
}

function buildText(graph: SceneGraph, count: number): void {
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      graph.addNode(
        createNode('text', {
          transform: { ...place(i), height: 80 },
          text: textComponent(buildTextDocFragment(threeLineParagraphSpec(i))),
        }),
        null,
      );
    }
  });
}

function buildEffects(graph: SceneGraph, count: number, seed = 3): void {
  const rnd = lcg(seed);
  const SHADOW: Effect = {
    type: 'dropShadow',
    visible: true,
    color: { r: 0, g: 0, b: 0, a: 0.4 },
    offset: { x: 0, y: 4 },
    radius: 8,
    spread: 0,
  };
  const BLUR: Effect = { type: 'blur', visible: true, radius: 4 };
  const INNER: Effect = {
    type: 'innerShadow',
    visible: true,
    color: { r: 0, g: 0, b: 0, a: 0.5 },
    offset: { x: 0, y: 2 },
    radius: 6,
    spread: 0,
  };
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const effect = i % 4 < 2 ? SHADOW : i % 4 === 2 ? BLUR : INNER; // 50/25/25
      graph.addNode(
        createNode('rect', {
          transform: place(i),
          fills: { fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })] },
          effects: { effects: [effect] },
        }),
        null,
      );
    }
  });
}

export const BENCH_SCENES: Record<BenchSceneId, (graph: SceneGraph) => void> = {
  'mixed-1k': (g) => buildMixed(g, 1000),
  'mixed-10k': (g) => buildMixed(g, 10000),
  'rects-50k': (g) => buildRects(g, 50000),
  'text-5k': (g) => buildText(g, 5000),
  'effects-2k': (g) => buildEffects(g, 2000),
};

export function buildBenchScene(graph: SceneGraph, id: BenchSceneId): void {
  BENCH_SCENES[id](graph);
}
