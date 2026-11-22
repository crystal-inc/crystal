import { createNode, type CreateNodeInit } from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import {
  BLEND_MODES,
  NEUTRAL_IMAGE_ADJUSTMENTS,
  solidFill,
  type Effect,
  type Paint,
} from '@repo/paint';
import { uniformValue } from '@repo/shared';
import {
  TIME_EFFECT_PROGRAM,
  TIME_FILL_PROGRAM,
} from '@/features/editor/bench/buildProgramBenchScene';

export const EFFECT_SCENE_BOARDS = {
  'effects-10k': 100,
  'effects-200k': 2000,
} as const;

const blue = { r: 0.14, g: 0.38, b: 0.85, a: 1 };
const gold = { r: 1, g: 0.79, b: 0.23, a: 1 };
const shadow = { r: 0, g: 0.04, b: 0.15, a: 0.48 };
const stops = [
  { id: 'blue', position: 0, color: blue },
  { id: 'gold', position: 1, color: gold },
];
const center = { x: 0.5, y: 0.5 };
const radius = { x: 0.55, y: 0.8 };
const paints = (imageHash: string): readonly Paint[] => [
  { type: 'linear-gradient', stops, angle: 35 },
  { type: 'radial-gradient', stops, center, radius },
  { type: 'angular-gradient', stops, center, angle: 20 },
  { type: 'diamond-gradient', stops, center, radius },
  {
    type: 'image',
    imageHash,
    scaleMode: 'crop',
    adjustments: {
      ...NEUTRAL_IMAGE_ADJUSTMENTS,
      contrast: 0.18,
      shadows: 0.25,
    },
  },
  { type: 'program', programId: TIME_FILL_PROGRAM.id, inputs: {} },
];

const shadows: readonly Effect[] = [
  {
    type: 'dropShadow',
    visible: true,
    radius: 9,
    spread: 1,
    offset: { x: 2, y: 4 },
    color: shadow,
  },
  {
    type: 'innerShadow',
    visible: true,
    radius: 4,
    offset: { x: 0, y: 2 },
    color: shadow,
  },
];
const filters: readonly Effect[] = [
  { type: 'backgroundBlur', visible: true, radius: 8 },
  { type: 'blur', visible: true, radius: 2 },
  {
    type: 'program',
    visible: true,
    programId: TIME_EFFECT_PROGRAM.id,
    inputs: {},
  },
];
const marks = ['rect', 'ellipse', 'polygon', 'star'] as const;

/** Fourteen photo-backed cards per modern board. Overlay a chart on each photo.
 * Exactly 100 marks per board carry layered paints, a stroke and three effects.
 * Group, section, connectors and export slices are additional authored nodes.
 */
export function addEffectCharts(
  graph: SceneGraph,
  board: number,
  imageIds: readonly string[],
): void {
  const boardId = `modern-board-${board}`;
  const chartPaints = paints(imageIds[board % imageIds.length]!);
  const add = (
    type: Parameters<typeof createNode>[0],
    id: string,
    parent: string | null,
    init: CreateNodeInit,
  ) => graph.addNode({ ...createNode(type, init), id, name: id }, parent);
  let mark = 0;
  for (let card = 0; card < 14; card++) {
    const chart = `${boardId}-chart-${card}`;
    const x = 36 + (card % 4) * 320;
    const y = 180 + Math.floor(card / 4) * 420;
    add('group', chart, boardId, {
      transform: { x, y, width: 236, height: 96 },
    });
    for (let col = 0; col < (card < 2 ? 8 : 7); col++, mark++) {
      const height = 18 + ((board + mark * 7) % 42);
      add(marks[mark % marks.length]!, `${chart}-mark-${col}`, chart, {
        transform: { x: 7 + col * 27, y: 75 - height, width: 24, height },
        appearance: { blendMode: BLEND_MODES[mark % BLEND_MODES.length]! },
        fills: {
          fills: [
            solidFill(blue),
            {
              paint: chartPaints[mark % chartPaints.length]!,
              visible: true,
              opacity: 0.78,
            },
          ],
        },
        strokes: {
          strokes: [
            {
              paint: { type: 'solid', color: gold },
              weight: uniformValue(1),
              opacity: 0.8,
              visible: true,
              position: (['inside', 'center', 'outside'] as const)[mark % 3]!,
            },
          ],
        },
        effects: { effects: [...shadows, filters[mark % filters.length]!] },
      });
    }
    // A trend line over the photo contains cubic segments, unlike the card's
    // straight-edged vector icon. The camera passes across both at each zoom.
    add('path', `${chart}-trend`, chart, {
      transform: { x: 5, y: 10, width: 225, height: 46 },
      path: {
        fillRule: 'nonzero',
        subPaths: [
          {
            closed: false,
            vertices: Array.from({ length: 46 }, (_, point) => {
              const phase = point * 0.32 + card + board;
              const slope = Math.cos(phase) * 1.8;
              return {
                x: point * 5,
                y: 23 + Math.sin(phase) * 17,
                handleIn: { x: -1.66, y: -slope },
                handleOut: { x: 1.66, y: slope },
                vertexType: 'mirrored' as const,
              };
            }),
          },
        ],
      },
      fills: { fills: [] },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: gold },
            weight: uniformValue(2),
            position: 'center',
            opacity: 0.9,
            visible: true,
            dashCap: 'round',
            dashPattern: [5, 3],
          },
        ],
      },
    });
    for (const [i, type] of (['line', 'arrow'] as const).entries())
      add(type, `${chart}-axis-${type}`, chart, {
        transform: { x: 4, y: 76 + i * 4, width: 223, height: 0 },
      });
  }
  // Keep organizational/export nodes populated and away from the chart grab points.
  const section = `${boardId}-exports`;
  const { x, y, width } = graph.getNode(boardId)!.components.transform;
  add('section', section, null, {
    transform: { x: x + width + 12, y, width: 110, height: 36 },
  });
  graph.addNode(
    {
      ...createNode(
        'text',
        { transform: { x: 4, y: 4, width: 102, height: 28 } },
        { content: { textContent: 'Chart exports' } },
      ),
      id: `${section}-label`,
    },
    section,
  );
  add('slice', `${section}-slice`, null, {
    transform: { x: x + 36, y: y + 180, width: 236, height: 96 },
  });
}
