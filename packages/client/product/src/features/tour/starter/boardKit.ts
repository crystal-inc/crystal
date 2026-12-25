import { polygons, run, text } from './markup';

/** The board's shared pieces: editor chrome, raised panels and icons. */

export const MEDIUM = '{brand.weight.medium}';
export const REGULAR = '{brand.weight.regular}';

type Points = readonly (readonly [number, number])[];

interface IconPaint {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  /** Stroke attributes written as they are, e.g. a dashed stroke. */
  strokeMarkup?: string;
}

/** A small straight-edged icon drawn as one Path. */
export function icon(
  id: string,
  name: string,
  [w, h]: readonly [number, number],
  shapes: readonly Points[],
  closed: boolean,
  { fill, stroke, strokeWidth = 1.1, strokeMarkup }: IconPaint,
): string {
  const paint = fill ? `fill="${fill}"` : 'fill={[]}';
  const outline =
    strokeMarkup ??
    (stroke
      ? `stroke="${stroke}" strokeWidth={${strokeWidth}} strokeAlign="center"`
      : 'stroke={[]}');
  return `<Path id="${id}" name="${name}" x={0} y={0} w={${w}} h={${h}} ${paint} ${outline} subPaths={${polygons(shapes, closed)}} />`;
}

export const ICON = {
  frame: [
    [
      [3, 0.5],
      [3, 10.5],
    ],
    [
      [8, 0.5],
      [8, 10.5],
    ],
    [
      [0.5, 3],
      [10.5, 3],
    ],
    [
      [0.5, 8],
      [10.5, 8],
    ],
  ],
  columns: [
    [
      [0.5, 2],
      [4.5, 2],
      [4.5, 9],
      [0.5, 9],
    ],
    [
      [6.5, 2],
      [10.5, 2],
      [10.5, 9],
      [6.5, 9],
    ],
  ],
  square: [
    [
      [1, 1],
      [10, 1],
      [10, 10],
      [1, 10],
    ],
  ],
  diamond: [
    [
      [6, 1.2],
      [10.8, 6],
      [6, 10.8],
      [1.2, 6],
    ],
  ],
  component: [
    [5, 2.25],
    [2.25, 5],
    [7.75, 5],
    [5, 7.75],
  ].map(([x, y]): Points => [
    [x, y - 1.75],
    [x + 1.75, y],
    [x, y + 1.75],
    [x - 1.75, y],
  ]),
  up: [
    [
      [5, 10.5],
      [5, 1],
    ],
    [
      [1, 5],
      [5, 1],
      [9, 5],
    ],
  ],
  download: [
    [
      [5, 1],
      [5, 8.5],
    ],
    [
      [1.5, 5.5],
      [5, 9],
      [8.5, 5.5],
    ],
    [
      [1, 11.2],
      [9, 11.2],
    ],
  ],
  arrow: [
    [
      [1, 7],
      [20, 7],
    ],
    [
      [15, 2],
      [20, 7],
      [15, 12],
    ],
  ],
  cursor: [
    [
      [1.5, 1.5],
      [1.5, 16],
      [5.5, 12.2],
      [8.4, 18.4],
      [11, 17.2],
      [8.2, 11.2],
      [14, 11.2],
    ],
  ],
  /** The collaborator cursor the editor draws (render-core `draw_cursor_arrow`, 14 px). */
} satisfies Record<string, readonly Points[]>;

export function imageFill(key: string, scaleMode = 'fill'): string {
  return JSON.stringify([
    {
      paint: { type: 'image', imageHash: key, scaleMode },
      opacity: 1,
      visible: true,
    },
  ]);
}

/** A dashed stroke whose colour is bound to a token. */
export function dashedStroke(
  referenceId: string,
  token: string,
  width: number,
  dash: [number, number],
): string {
  const stroke = [
    {
      referenceId,
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      weight: { kind: 'uniform', value: width },
      opacity: 1,
      position: 'center',
      visible: true,
      dashPattern: dash,
    },
  ];
  return `stroke={${JSON.stringify(stroke)}} bind={{"stroke:${referenceId}:paint":{"source":"${token}"}}}`;
}

/** A small editor label above a frame: an optional icon, then its name. */
export function frameName(
  id: string,
  label: string,
  glyph = '',
  fill = '{board.color.label}',
) {
  return `<Frame id="${id}" name="Frame name" x={0} y={0} w={80} h={14} fill={[]} layout="row" align="center" gap={4} padding={0} clip={false}>
        ${glyph}
        ${text(`${id}-label`, 'Label', { size: '{board.size.small}', weight: MEDIUM, fill }, run(label, -0.5))}
      </Frame>`;
}

/** A white raised panel's look: hairline, soft shadow. */
export const RAISED = `fill="{board.color.card}" stroke="{board.color.line}" strokeWidth={1} strokeAlign="inside" effects="{board.effect.raised}"`;

/** A selection handle: a small white square with a blue edge. */
export function handle(id: string, x: number, y: number, size = 7) {
  return `<Frame id="${id}" name="Handle" x={${x}} y={${y}} w={${size}} h={${size}} absolute={true} fill="{board.color.card}" stroke="{board.color.select}" strokeWidth={1} strokeAlign="inside" clip={false} />`;
}

/** A selection's outline and four corner handles, around a `w` × `h` box at the origin. */
export function selection(id: string, w: number, h: number, size = 7) {
  const at = -Math.round(size / 2);
  return `<Frame id="${id}" name="Selection" x={0} y={0} w={${w}} h={${h}} absolute={true} fill={[]} stroke="{board.color.select}" strokeWidth={1} strokeAlign="outside" clip={false} />
      ${handle(`${id}-tl`, at, at, size)}
      ${handle(`${id}-tr`, w + at, at, size)}
      ${handle(`${id}-bl`, at, h + at, size)}
      ${handle(`${id}-br`, w + at, h + at, size)}`;
}

/** A blue editor badge (a gap or a size). */
export function badge(id: string, label: string, x: number, y: number) {
  return `<Frame id="${id}" name="Badge" x={${x}} y={${y}} w={40} h={18} absolute={true} fill="{board.color.select}" radius="{board.radius.swatch}" layout="row" align="center" gap={0} padding={[2, 5, 2, 5]} clip={false}>
        ${text(`${id}-label`, 'Label', { size: '{board.size.tiny}', weight: MEDIUM, fill: '{board.color.card}' }, run(label))}
      </Frame>`;
}
