import { uniformValue } from '@repo/shared';
import {
  createNode as createEngineNode,
  createInstanceNode,
  buildTextDocFragment,
  type CreateNodeInit,
  type NodeType,
  type PathVertex,
  type TextComponent,
  type TransformComponent,
} from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import {
  solidFill,
  type Effect,
  type Fill,
  type GradientPaint,
  type Stroke,
} from '@repo/paint';

/**
 * Deterministic benchmark scenes (S1–S5) for the renderer perf baseline.
 *
 * Each scene is built on a LIVE engine `SceneGraph` via `graph.addNode(createBenchNode(...))`,
 * with all randomness sourced from a seeded LCG so a scene is byte-for-byte
 * repeatable across runs. The builders are pure loops — no `Math.random`, no
 * time, no I/O — so two graphs built with the same scene id are structurally
 * identical (same transforms, same fills, same effects).
 *
 * The scenes scale up to stress different rendering costs:
 *  - S1/S2 — mixed content (solid + gradient rects, text, nested frames) plus
 *            a fixed all-kinds showcase row below the grid (ellipse / line /
 *            arrow / path / section) for the render-core visual smoke (B.7)
 *  - S3    — a flood of solid rects in a grid (fill batching)
 *  - S4    — text-heavy (glyph layout + atlas)
 *  - S5    — effect-heavy (shadow / blur filter passes)
 */
export type BenchSceneId =
  | 'mixed-1k'
  | 'mixed-10k'
  | 'rects-50k'
  | 'text-5k'
  | 'effects-2k'
  | 'effects-layered-1k'
  | 'effects-backdrop-500'
  | 'instances-1k'
  | 'flat-100k'
  | 'real-file'
  | 'heavy-mixed'
  | 'gradients-2k'
  | 'flat-2k'
  | 'parity-surface';

/** 32-bit linear congruential generator → [0, 1] (1.0 only when s === 0xffffffff). Numerical-Recipes constants. */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0), s / 0xffffffff);
}

const GRID = 40;
function place(i: number) {
  return {
    x: (i % GRID) * 140,
    y: Math.floor(i / GRID) * 140,
    width: 100,
    height: 100,
  };
}

type BenchNodeInit = Omit<CreateNodeInit, 'transform'> & {
  transform: Omit<TransformComponent, 'rotation'> & { rotation?: number };
};

function createBenchNode(type: NodeType, init: BenchNodeInit) {
  return createEngineNode(type, {
    ...init,
    transform: { ...init.transform, rotation: init.transform.rotation ?? 0 },
  });
}

const FONT_SIZES = [12, 16, 24, 32] as const;

/** Three-line paragraph spec for `buildTextDocFragment`, font-size cycling over FONT_SIZES. */
function threeLineParagraphSpec(i: number) {
  const size = FONT_SIZES[i % FONT_SIZES.length];
  const marks = [{ type: 'fontSize', attrs: { value: size, tokenRef: null } }];
  return [0, 1, 2].map((line) => ({
    runs: [{ text: `Lorem ipsum dolor ${i}-${line}`, marks }],
  }));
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

function solidStroke(
  color: { r: number; g: number; b: number; a: number },
  width: number,
): Stroke {
  return {
    paint: { type: 'solid', color },
    weight: uniformValue(width),
    opacity: 1,
    position: 'center',
    visible: true,
  };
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
    createBenchNode('ellipse', {
      transform: { x: 0, y, width: 100, height: 100 },
      fills: {
        fills: [
          {
            paint: {
              type: 'linear-gradient',
              angle: 0,
              stops: [
                {
                  id: 'stop-0',
                  position: 0,
                  color: { r: 1, g: 0, b: 0, a: 1 },
                },
                {
                  id: 'stop-1',
                  position: 1,
                  color: { r: 0, g: 0, b: 1, a: 1 },
                },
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
    createBenchNode('line', {
      transform: { x: 140, y, width: 100, height: 50 },
      points: {
        points: [
          [0, 0],
          [50, 50],
          [100, 0],
        ],
      },
      strokes: { strokes: [solidStroke({ r: 0.2, g: 0.2, b: 0.2, a: 1 }, 4)] },
    }),
    null,
  );

  // Arrow with BOTH head kinds: arrow wings at the start, a circle dot at the
  // end (circle arrowheads are NEW in v2 — matrix §11 re-baseline).
  graph.addNode(
    createBenchNode('arrow', {
      transform: { x: 280, y: y + 25, width: 100, height: 0 },
      points: {
        points: [
          [0, 0],
          [100, 0],
        ],
      },
      arrowheads: { startArrowhead: 'arrow', endArrowhead: 'circle' },
      strokes: { strokes: [solidStroke({ r: 0.85, g: 0.2, b: 0.2, a: 1 }, 4)] },
    }),
    null,
  );

  // Two-subpath even-odd path: outer 100×100 square + inner 25..75 square →
  // the inner region is a HOLE (ring).
  graph.addNode(
    createBenchNode('path', {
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
  const section = createBenchNode('section', {
    transform: { x: 560, y, width: 160, height: 120 },
  });
  graph.addNode(section, null);
  graph.addNode(
    createBenchNode('rect', {
      transform: { x: 120, y: 40, width: 80, height: 40 },
      fills: { fills: [solidFill({ r: 0.9, g: 0.6, b: 0.1, a: 1 })] },
    }),
    section.id,
  );
}

/**
 * Exported (rather than kept private like its `buildRects`/`buildText`/…
 * siblings) so `@repo/perf`'s committed-scene generator can build a THIRD
 * "mixed" size outside the fixed `BENCH_SCENES` catalog (`mixed-1k` and
 * `mixed-10k` only) without a second, drifting implementation of the same
 * grid. `count` is grid CELLS, not total nodes — ~5% of cells become a
 * 10-child frame, so the graph's actual node count runs ~1.5x `count`.
 */
export function buildMixed(graph: SceneGraph, count: number, seed = 1): void {
  const rnd = lcg(seed);
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const t = place(i);
      const roll = i % 20; // 14 solid, 3 gradient, 2 text, 1 frame
      if (roll < 14) {
        graph.addNode(
          createBenchNode('rect', {
            transform: t,
            fills: {
              fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })],
            },
          }),
          null,
        );
      } else if (roll < 17) {
        graph.addNode(
          createBenchNode('rect', {
            transform: t,
            fills: {
              fills: [
                {
                  paint: {
                    type: 'linear-gradient',
                    angle: 45,
                    stops: [
                      {
                        id: 'stop-0',
                        position: 0,
                        color: { r: 1, g: 0, b: 0, a: 1 },
                      },
                      {
                        id: 'stop-1',
                        position: 1,
                        color: { r: 0, g: 0, b: 1, a: 1 },
                      },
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
          createBenchNode('text', {
            transform: { ...t, height: 60 },
            text: textComponent(
              buildTextDocFragment(threeLineParagraphSpec(i)),
            ),
          }),
          null,
        );
      } else {
        const frame = createBenchNode('frame', {
          transform: { ...t, width: 120, height: 120 },
        });
        graph.addNode(frame, null);
        for (let c = 0; c < 10; c++) {
          graph.addNode(
            createBenchNode('rect', {
              transform: {
                x: (c % 5) * 22,
                y: Math.floor(c / 5) * 22,
                width: 20,
                height: 20,
              },
            }),
            frame.id,
          );
        }
      }
    }
    appendKindShowcaseRow(graph, count);
  });
}

/**
 * BLOK-1 (pomiar gradientów) — `gradients-2k`: ta sama siatka `place(i)` co
 * effects-2k/flat, każdy rect z JEDNYM gradientowym fillem, typy cyklicznie
 * 25/25/25/25: linear / radial / angular / diamond (diamond = custom SkSL w
 * render-core — główny podejrzany kosztowy). Deterministyczne kolory (LCG).
 */
function buildGradients(graph: SceneGraph, count: number, seed = 7): void {
  const rnd = lcg(seed);
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const stops = [
        {
          id: 'stop-0',
          position: 0,
          color: { r: rnd(), g: rnd(), b: rnd(), a: 1 },
        },
        {
          id: 'stop-1',
          position: 1,
          color: { r: rnd(), g: rnd(), b: rnd(), a: 1 },
        },
      ];
      const kind = i % 4;
      const paint =
        kind === 0
          ? ({ type: 'linear-gradient', stops, angle: 45 } as const)
          : kind === 1
            ? ({
                type: 'radial-gradient',
                stops,
                center: { x: 0.5, y: 0.5 },
                radius: { x: 0.5, y: 0.5 },
              } as const)
            : kind === 2
              ? ({
                  type: 'angular-gradient',
                  stops,
                  center: { x: 0.5, y: 0.5 },
                  angle: 0,
                } as const)
              : ({
                  type: 'diamond-gradient',
                  stops,
                  center: { x: 0.5, y: 0.5 },
                  radius: { x: 0.5, y: 0.5 },
                } as const);
      graph.addNode(
        createBenchNode('rect', {
          transform: place(i),
          fills: { fills: [{ paint, opacity: 1, visible: true }] },
        }),
        null,
      );
    }
  });
}

function buildRects(graph: SceneGraph, count: number, seed = 2): void {
  const rnd = lcg(seed);
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      graph.addNode(
        createBenchNode('rect', {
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
        createBenchNode('text', {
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
        createBenchNode('rect', {
          transform: place(i),
          fills: { fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })] },
          effects: { effects: [effect] },
        }),
        null,
      );
    }
  });
}

/** Multi-fill sources take the isolated Gaussian route; large radii expose
 * readiness and zoom-settle work that effects-2k's solid, lightly blurred
 * rectangles cannot measure. */
function buildLayeredEffects(graph: SceneGraph, count: number): void {
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      graph.addNode(
        createBenchNode('rect', {
          transform: place(i),
          fills: {
            fills: [
              solidFill({ r: 0.12, g: 0.35, b: 0.82, a: 1 }),
              solidFill({ r: 1, g: 0.18, b: 0.32, a: 0.35 }),
            ],
          },
          effects: { effects: [{ type: 'blur', visible: true, radius: i % 2 ? 64 : 32 }] },
        }),
        null,
      );
    }
  });
}

/** Real backdrop sampling: two contrasting siblings sit underneath each
 * translucent pane. All three are roots so the paint order is unambiguous. */
function buildBackdropEffects(graph: SceneGraph, count: number): void {
  const frost: Effect = { type: 'backgroundBlur', visible: true, radius: 40 };
  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const { x, y } = place(i);
      for (const [dx, color] of [
        [0, { r: 0.08, g: 0.26, b: 0.95, a: 1 }],
        [50, { r: 0.98, g: 0.15, b: 0.22, a: 1 }],
      ] as const) {
        graph.addNode(
          createBenchNode('rect', {
            transform: { x: x + dx, y, width: 50, height: 100 },
            fills: { fills: [solidFill(color)] },
          }),
          null,
        );
      }
      graph.addNode(
        createBenchNode('rect', {
          transform: { x: x + 10, y: y + 10, width: 80, height: 80 },
          fills: { fills: [solidFill({ r: 1, g: 1, b: 1, a: 0.2 })] },
          effects: { effects: [frost] },
        }),
        null,
      );
    }
  });
}

/**
 * S6 `flat-100k` — 100,000 flat solid rects in the grid (the tiling-hypothesis
 * UPPER BOUND). Pure flat children, no nesting, no effects: the paint-walk-node
 * count per painted tile must stay ~flat as the scene grows from 10k to 100k —
 * that flatness IS the tiling hypothesis the GATE validates. Reuses `buildRects`
 * (its own seed), so the first 50k rects are byte-identical to `rects-50k`.
 */

const AUTO_LAYOUT_VERTICAL: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  direction: 'vertical',
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  alignment: { horizontal: 'start', vertical: 'start' },
  distribution: { mode: 'packed', gap: 8 },
  padding: { top: 12, right: 12, bottom: 12, left: 12 },
};

/**
 * One realistic "card" cluster at world `(ox, oy)`: an auto-layout frame holding
 * a text title, two solid rects (one with a drop shadow), and an image — the
 * mixed-content shape a real document is full of. Returns the node count it
 * added so the caller can hit a target total deterministically.
 */
function appendRealCard(
  graph: SceneGraph,
  ox: number,
  oy: number,
  i: number,
  rnd: () => number,
): number {
  const card = createBenchNode('frame', {
    transform: { x: ox, y: oy, width: 220, height: 260 },
    children: { clipContent: true, flexLayout: AUTO_LAYOUT_VERTICAL },
  });
  graph.addNode(card, null);

  const title = createBenchNode('text', {
    transform: { x: 0, y: 0, width: 196, height: 40 },
    text: textComponent(buildTextDocFragment(threeLineParagraphSpec(i))),
  });
  graph.addNode(title, card.id);

  const banner = createBenchNode('rect', {
    transform: { x: 0, y: 0, width: 196, height: 80 },
    fills: { fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })] },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 0.3 },
          offset: { x: 0, y: 3 },
          radius: 6,
          spread: 0,
        },
      ],
    },
  });
  graph.addNode(banner, card.id);

  const chip = createBenchNode('rect', {
    transform: { x: 0, y: 0, width: 96, height: 28 },
    fills: { fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })] },
    cornerRadius: { cornerRadius: uniformValue(6) },
  });
  graph.addNode(chip, card.id);

  // An image node (its src interns to an asset id; no bytes registered in the
  // bench → the decode pre-pass no-ops and it paints the gray placeholder, but
  // the Image-kind walk + asset reference still cross the wire).
  const img = createBenchNode('image', {
    transform: { x: 0, y: 0, width: 196, height: 80 },
    image: { src: `bench://card-${i % 8}.png`, fit: 'cover' },
  });
  graph.addNode(img, card.id);

  return 5; // card + title + banner + chip + img
}

/**
 * S7 `real-file` — a ~10k-node REALISTIC document: a grid of auto-layout cards
 * (frame + text + effect rect + chip + image) PLUS a reusable component set with
 * a handful of instances. The realistic target the tiling hypothesis must serve
 * (not just a flood of flat rects). Deterministic: a single seeded LCG drives
 * every fill, fixed coordinates everywhere else, fixed instance count.
 */
function buildRealFile(graph: SceneGraph, seed = 7): void {
  const rnd = lcg(seed);
  const CARD_COLS = 8;
  const CARD_W = 260;
  const CARD_H = 300;
  const TARGET_CARDS = 1980; // 1980 × 5 = 9900 nodes from cards

  graph.batchUpdate(() => {
    for (let i = 0; i < TARGET_CARDS; i++) {
      const ox = (i % CARD_COLS) * CARD_W;
      const oy = Math.floor(i / CARD_COLS) * CARD_H;
      appendRealCard(graph, ox, oy, i, rnd);
    }

    // A reusable component set (a frame marked componentSet + component) with one
    // variant frame and a child rect, plus a few instances of it — the
    // component-system content a real file carries. Placed in a fixed band below
    // the card grid.
    const setY = Math.ceil(TARGET_CARDS / CARD_COLS) * CARD_H + 80;
    const set = createBenchNode('frame', {
      transform: { x: 0, y: setY, width: 140, height: 120 },
      children: {},
    });
    graph.addNode(set, null);

    const variant = createBenchNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 100 },
      children: {},
    });
    graph.addNode(variant, set.id);
    graph.updateComponent(variant.id, 'componentVariant', { coordinates: {} });
    graph.updateComponent(set.id, 'componentSet', {
      defaultVariantId: variant.id,
      variantAxes: [],
    });

    const variantChild = createBenchNode('rect', {
      transform: { x: 10, y: 10, width: 100, height: 80 },
      fills: { fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })] },
    });
    graph.addNode(variantChild, variant.id);

    for (let k = 0; k < 24; k++) {
      const instance = createInstanceNode({
        transform: {
          x: 200 + (k % 12) * 160,
          y: setY + Math.floor(k / 12) * 140,
          width: 120,
          height: 100,
          rotation: 0,
        },
        componentSetId: set.id,
        variantId: variant.id,
      });
      graph.addNode(instance, null);
    }
  });
}

/**
 * S8 `instances-1k` — the COMPONENT-INSTANCE stress scene (8d.3 coverage). A band
 * of `VARIANT_COUNT` (20) component sets — each a componentSet frame holding one
 * variant frame + a colored child rect — followed by `INSTANCE_COUNT` (1000)
 * instances spread across a wide grid, round-robin referencing the variants. The
 * spread is the point: panning the camera across the grid brings instances in and
 * out of view, so their zoom-stepped variant snapshots bake on first view, blit on
 * warm pan, and evict when scrolled far off-screen — the only bench scene that
 * exercises the instance-snapshot subsystem (every other scene has `inst_est == 0`).
 * Deterministic: a single seeded LCG drives every variant fill, fixed coordinates
 * everywhere else, fixed round-robin instance→variant mapping. ~1k instances + 20
 * sets × 3 nodes = ~1060 nodes → fast to generate.
 */
function buildInstances(graph: SceneGraph, seed = 8): void {
  const rnd = lcg(seed);
  const VARIANT_COUNT = 20;
  const INSTANCE_COUNT = 1000;
  const INSTANCE_COLS = 40; // 1000 / 40 = 25 rows, spread wide so panning crosses them
  const INSTANCE_PITCH = 200; // world units between instance origins

  // Per-variant set id + variant id, filled by the set-creation loop and read by
  // the instance loop (instances reference both via the `instance` component).
  const setIds: string[] = [];
  const variantIds: string[] = [];

  graph.batchUpdate(() => {
    // The component sets live in a fixed band ABOVE the instance grid (negative y),
    // so the instance grid itself starts at the world origin.
    for (let v = 0; v < VARIANT_COUNT; v++) {
      const set = createBenchNode('frame', {
        transform: { x: v * 180, y: -260, width: 140, height: 120 },
        children: {},
      });
      graph.addNode(set, null);

      const variant = createBenchNode('frame', {
        transform: { x: 0, y: 0, width: 120, height: 100 },
        children: {},
      });
      graph.addNode(variant, set.id);
      graph.updateComponent(variant.id, 'componentVariant', {
        coordinates: {},
      });
      graph.updateComponent(set.id, 'componentSet', {
        defaultVariantId: variant.id,
        variantAxes: [],
      });

      const variantChild = createBenchNode('rect', {
        transform: { x: 10, y: 10, width: 100, height: 80 },
        fills: { fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })] },
      });
      graph.addNode(variantChild, variant.id);

      setIds.push(set.id);
      variantIds.push(variant.id);
    }

    for (let i = 0; i < INSTANCE_COUNT; i++) {
      const v = i % VARIANT_COUNT;
      const instance = createInstanceNode({
        transform: {
          x: (i % INSTANCE_COLS) * INSTANCE_PITCH,
          y: Math.floor(i / INSTANCE_COLS) * INSTANCE_PITCH,
          width: 120,
          height: 100,
          rotation: 0,
        },
        componentSetId: setIds[v],
        variantId: variantIds[v],
      });
      graph.addNode(instance, null);
    }
  });
}

/**
 * `heavy-mixed` — the WORST-CASE continuous-zoom stress scene. Densely packs
 * thousands of EXPENSIVE-to-bake nodes — drop shadows, inner shadows, layer blur,
 * gradients — INTERLEAVED with thousands of text nodes, all in a tight grid so a
 * large fraction is on-screen at once at every working zoom band. This is the
 * scene that reproduces the continuous-zoom stutter: a smooth zoom sweep brings
 * many shadow/blur/gradient leaves AND text nodes across band boundaries, so any
 * per-band re-bake / re-layout storm shows up as a multi-ms frame spike.
 *
 * Layout: a `DENSE_COLS`-wide grid at a tight `PITCH`, cycling node kinds so every
 * neighborhood mixes shadows + blur + inner shadows + gradients + text. ~6000 nodes
 * at 100px boxes on a 110px pitch → a ~6.6k-wide × ~6.6k-tall world packed edge to
 * edge, so the 1600×1000 viewport sees hundreds of expensive nodes at scale 1.0
 * and the whole field as a zoom-out sweep crosses every band. Deterministic: one
 * seeded LCG drives every fill; fixed coordinates + a fixed kind cycle otherwise.
 */
function buildHeavyMixed(graph: SceneGraph, count = 6000, seed = 11): void {
  const rnd = lcg(seed);
  const DENSE_COLS = 78;
  const PITCH = 110;
  const BOX = 100;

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
  const gradientPaint = {
    type: 'linear-gradient' as const,
    angle: 45,
    stops: [
      { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
      { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
    ],
  };

  graph.batchUpdate(() => {
    for (let i = 0; i < count; i++) {
      const x = (i % DENSE_COLS) * PITCH;
      const y = Math.floor(i / DENSE_COLS) * PITCH;
      // Kind cycle (period 6): shadow rect, inner-shadow rect, blur rect,
      // gradient rect, text, text — so every neighborhood mixes all the
      // expensive-to-bake kinds AND text. ~33% effects, ~17% gradient, ~33% text.
      const roll = i % 6;
      if (roll === 0 || roll === 1) {
        const effect = roll === 0 ? SHADOW : INNER;
        graph.addNode(
          createBenchNode('rect', {
            transform: { x, y, width: BOX, height: BOX },
            fills: {
              fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })],
            },
            effects: { effects: [effect] },
          }),
          null,
        );
      } else if (roll === 2) {
        graph.addNode(
          createBenchNode('rect', {
            transform: { x, y, width: BOX, height: BOX },
            fills: {
              fills: [solidFill({ r: rnd(), g: rnd(), b: rnd(), a: 1 })],
            },
            effects: { effects: [BLUR] },
          }),
          null,
        );
      } else if (roll === 3) {
        graph.addNode(
          createBenchNode('rect', {
            transform: { x, y, width: BOX, height: BOX },
            fills: {
              fills: [{ paint: gradientPaint, opacity: 1, visible: true }],
            },
          }),
          null,
        );
      } else {
        graph.addNode(
          createBenchNode('text', {
            transform: { x, y, width: BOX, height: 60 },
            text: textComponent(
              buildTextDocFragment(threeLineParagraphSpec(i)),
            ),
          }),
          null,
        );
      }
    }
  });
}

/**
 * B#4 — the PARITY-SURFACE breadth scene. The shadow corpus historically only
 * exercised LINEAR gradients, CENTER strokes, and unsmoothed corners, so parity
 * for the rest of render-core's non-text drawing surface was never measured. This
 * fixed-coordinate scene lays out
 * one node per uncovered draw feature in a tidy band so the dual-render harness can
 * score each in isolation:
 *
 *   - radial / angular / diamond gradient fills (only linear was covered),
 *   - INSIDE-aligned stroke + OUTSIDE-aligned stroke (only center was covered),
 *   - a high-cornerSmoothing SQUIRCLE (rounded-rect smoothing was never covered),
 *   - a MULTI-FILL node (two stacked semi-transparent fills — fill ORDER + alpha
 *     compositing),
 *   - a CLIPPED frame whose child overflows its right/bottom edge (clipContent —
 *     the mask the bench's plain frames never exercised),
 *   - an IMAGE node with a deterministic src (fit: 'cover'). NOTE: measuring real
 *     image fit/mask parity needs the asset BYTES registered on BOTH substrates
 *     (the asset-push wiring owned by the parallel asset task). Without it the image
 *     paints the gray placeholder on both, so this node only proves the image-KIND
 *     walk + asset reference cross the wire — true pixel parity is pending that wiring.
 *
 * Deterministic: a single seeded LCG drives the multi-fill colors; every transform,
 * gradient stop, stroke, and corner value is a fixed literal — byte-for-byte
 * repeatable. No DASHED stroke node: the engine `Stroke` model carries no dash
 * pattern (dashing is renderer chrome on slice / component-set outlines only), so a
 * dashed stroke is not representable as a scene node here.
 */
function gradientFill(
  paint: Exclude<GradientPaint, { type: 'linear-gradient' }>,
): Fill {
  return { paint, opacity: 1, visible: true };
}

function buildParitySurface(graph: SceneGraph, seed = 9): void {
  const rnd = lcg(seed);
  const Y = 0;
  const STOPS = [
    { id: 'stop-0', position: 0, color: { r: 1, g: 0.2, b: 0.1, a: 1 } },
    { id: 'stop-1', position: 1, color: { r: 0.1, g: 0.3, b: 1, a: 1 } },
  ];
  graph.batchUpdate(() => {
    // Radial gradient ellipse.
    graph.addNode(
      createBenchNode('ellipse', {
        transform: { x: 0, y: Y, width: 100, height: 100 },
        fills: {
          fills: [
            gradientFill({
              type: 'radial-gradient',
              center: { x: 0.5, y: 0.5 },
              radius: { x: 0.5, y: 0.5 },
              stops: STOPS,
            }),
          ],
        },
      }),
      null,
    );

    // Angular gradient rect.
    graph.addNode(
      createBenchNode('rect', {
        transform: { x: 140, y: Y, width: 100, height: 100 },
        fills: {
          fills: [
            gradientFill({
              type: 'angular-gradient',
              center: { x: 0.5, y: 0.5 },
              angle: 0,
              stops: STOPS,
            }),
          ],
        },
      }),
      null,
    );

    // Diamond gradient rect.
    graph.addNode(
      createBenchNode('rect', {
        transform: { x: 280, y: Y, width: 100, height: 100 },
        fills: {
          fills: [
            gradientFill({
              type: 'diamond-gradient',
              center: { x: 0.5, y: 0.5 },
              radius: { x: 0.5, y: 0.5 },
              stops: STOPS,
            }),
          ],
        },
      }),
      null,
    );

    // INSIDE-aligned thick stroke on a solid rect.
    graph.addNode(
      createBenchNode('rect', {
        transform: { x: 420, y: Y, width: 100, height: 100 },
        fills: { fills: [solidFill({ r: 0.9, g: 0.9, b: 0.9, a: 1 })] },
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: { r: 0.1, g: 0.1, b: 0.1, a: 1 } },
              weight: uniformValue(12),
              opacity: 1,
              position: 'inside',
              visible: true,
            },
          ],
        },
      }),
      null,
    );

    // OUTSIDE-aligned thick stroke on a solid rect.
    graph.addNode(
      createBenchNode('rect', {
        transform: { x: 560, y: Y, width: 100, height: 100 },
        fills: { fills: [solidFill({ r: 0.9, g: 0.9, b: 0.9, a: 1 })] },
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: { r: 0.1, g: 0.1, b: 0.1, a: 1 } },
              weight: uniformValue(12),
              opacity: 1,
              position: 'outside',
              visible: true,
            },
          ],
        },
      }),
      null,
    );

    // High-cornerSmoothing SQUIRCLE.
    graph.addNode(
      createBenchNode('rect', {
        transform: { x: 0, y: Y + 160, width: 100, height: 100 },
        fills: { fills: [solidFill({ r: 0.2, g: 0.7, b: 0.4, a: 1 })] },
        cornerRadius: { cornerRadius: uniformValue(28) },
        cornerSmoothing: { cornerSmoothing: 0.6 },
      }),
      null,
    );

    // MULTI-FILL node: two stacked semi-transparent fills (fill order + alpha).
    graph.addNode(
      createBenchNode('rect', {
        transform: { x: 140, y: Y + 160, width: 100, height: 100 },
        fills: {
          fills: [
            {
              paint: {
                type: 'solid',
                color: { r: rnd(), g: rnd(), b: rnd(), a: 1 },
              },
              opacity: 1,
              visible: true,
            },
            {
              paint: {
                type: 'solid',
                color: { r: rnd(), g: rnd(), b: rnd(), a: 1 },
              },
              opacity: 0.5,
              visible: true,
            },
          ],
        },
      }),
      null,
    );

    // CLIPPED frame whose child overflows the right + bottom edge.
    const clipped = createBenchNode('frame', {
      transform: { x: 280, y: Y + 160, width: 100, height: 100 },
      children: { clipContent: true },
      fills: { fills: [solidFill({ r: 0.95, g: 0.95, b: 0.85, a: 1 })] },
    });
    graph.addNode(clipped, null);
    graph.addNode(
      createBenchNode('rect', {
        transform: { x: 60, y: 60, width: 100, height: 100 },
        fills: { fills: [solidFill({ r: 0.85, g: 0.3, b: 0.2, a: 1 })] },
      }),
      clipped.id,
    );

    // IMAGE node (gray placeholder until the asset-push wiring registers bytes).
    graph.addNode(
      createBenchNode('image', {
        transform: { x: 420, y: Y + 160, width: 140, height: 100 },
        image: { src: 'bench://parity-surface.png', fit: 'cover' },
      }),
      null,
    );
  });
}

export const BENCH_SCENES: Record<BenchSceneId, (graph: SceneGraph) => void> = {
  'mixed-1k': (g) => buildMixed(g, 1000),
  'mixed-10k': (g) => buildMixed(g, 10000),
  'rects-50k': (g) => buildRects(g, 50000),
  // BLOK-1 pomiar gradientów (plan-dlugofalowy.md): para A/B o identycznej
  // geometrii — 2000 gradientów (cykl linear/radial/angular/diamond) vs 2000
  // solidów; różnica tilePaintUs/gradientFills = czysty koszt gradientów.
  'gradients-2k': (g) => buildGradients(g, 2000),
  'flat-2k': (g) => buildRects(g, 2000),
  'text-5k': (g) => buildText(g, 5000),
  'effects-2k': (g) => buildEffects(g, 2000),
  'effects-layered-1k': (g) => buildLayeredEffects(g, 1000),
  'effects-backdrop-500': (g) => buildBackdropEffects(g, 500),
  'instances-1k': (g) => buildInstances(g),
  'flat-100k': (g) => buildRects(g, 100000),
  'real-file': (g) => buildRealFile(g),
  'heavy-mixed': (g) => buildHeavyMixed(g),
  'parity-surface': (g) => buildParitySurface(g),
};

export function buildBenchScene(graph: SceneGraph, id: BenchSceneId): void {
  BENCH_SCENES[id](graph);
}
