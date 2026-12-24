import {
  CRYSTAL_MARK_PATHS,
  CRYSTAL_MARK_SIZE,
} from '@/shared/components/CrystalMark';

/** `.crystal` markup the welcome canvas is written in: the mark, text and the lockup. */

interface Point {
  x: number;
  y: number;
}

interface Vertex extends Point {
  handleIn: Point | null;
  handleOut: Point | null;
  vertexType: 'asymmetric' | 'straight';
}

const round = (value: number) => Math.round(value * 100) / 100;

/** One closed shape of the mark (absolute `M`, `C` and `L` commands) as Path vertices, scaled by `k`. */
function markShape(d: string, k: number) {
  const offset = (to: Point, from: Point): Point => ({
    x: round(to.x - from.x),
    y: round(to.y - from.y),
  });
  const vertices: Vertex[] = [];
  const add = (at: Point, handleIn: Point | null) =>
    vertices.push({
      ...at,
      handleIn,
      handleOut: null,
      vertexType: 'asymmetric',
    });
  for (const [, command, args = ''] of d.matchAll(/([A-Z])([^A-Z]*)/g)) {
    const numbers = (args.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const point = (i: number): Point => ({
      x: round((numbers[i] ?? 0) * k),
      y: round((numbers[i + 1] ?? 0) * k),
    });
    if (command === 'C') {
      for (let i = 0; i + 5 < numbers.length; i += 6) {
        const previous = vertices.at(-1);
        const end = point(i + 4);
        if (previous) previous.handleOut = offset(point(i), previous);
        add(end, offset(point(i + 2), end));
      }
    } else {
      for (let i = 0; i + 1 < numbers.length; i += 2) add(point(i), null);
    }
  }
  // The last point repeats the first: its incoming handle belongs to the start.
  const closing = vertices.pop();
  const first = vertices[0];
  if (closing && first) first.handleIn = closing.handleIn;
  return { closed: true, vertices };
}

export function mark(id: string, size: number, fill: string): string {
  const k = size / CRYSTAL_MARK_SIZE.width;
  const subPaths = CRYSTAL_MARK_PATHS.map((d) => markShape(d, k));
  return `<Path id="${id}" name="Crystal mark" x={0} y={0} w={${Math.round(CRYSTAL_MARK_SIZE.width * k)}} h={${Math.round(CRYSTAL_MARK_SIZE.height * k)}} fill="${fill}" stroke={[]} subPaths={${JSON.stringify(subPaths)}} />`;
}

export interface TextStyle {
  size: string;
  weight: string;
  fill: string;
  family?: string;
  /** The box width: what a wrapping (`auto-height`) text wraps at. */
  width?: number;
  /** Where a free-standing text sits; laid-out text leaves it at the origin. */
  at?: readonly [number, number];
}

export function text(
  id: string,
  name: string,
  style: TextStyle,
  body: string,
  extra = '',
): string {
  const [x, y] = style.at ?? [0, 0];
  const family = style.family ?? '{brand.font.sans}';
  // Runs that set their own weight keep it: a whole-Text weight binding would overwrite them.
  const weight = body.includes(' weight=') ? '' : ` weight="${style.weight}"`;
  // The runs carry the typography too: whole-Text bindings alone write marks out of schema order.
  const typeset = (runs: string) =>
    `<span size="${style.size}" family="${family}"${weight}>${runs}</span>`;
  const typed = body.includes('<p>')
    ? body.replace(
        /<p>(.*?)<\/p>/g,
        (_, runs: string) => `<p>${typeset(runs)}</p>`,
      )
    : typeset(body);
  return `<Text id="${id}" name="${name}" x={${x}} y={${y}} w={${style.width ?? 120}} h={24} family="${family}" size="${style.size}"${weight} fill="${style.fill}"${extra}>${typed}</Text>`;
}

/** A run with the letter spacing (and optionally line height) in percent, as the design sets it. */
export function run(body: string, tracking = 0, leading?: number): string {
  const height =
    leading === undefined
      ? ''
      : ` lineHeight={{"unit":"percent","value":${leading}}}`;
  return `<span letterSpacing={{"unit":"percent","value":${tracking}}}${height}>${body}</span>`;
}

export function lockup(
  id: string,
  markSize: number,
  fill: string,
  size: string,
) {
  return `<Frame id="${id}" name="Lockup" x={0} y={0} w={200} h={40} fill={[]} layout="row" gap={${Math.round(markSize * 0.35)}} padding={0} align="center">
      ${mark(`${id}-mark`, markSize, fill)}
      ${text(`${id}-word`, 'Wordmark', { size, weight: '{brand.weight.semibold}', fill }, run('Crystal', -3))}
    </Frame>`;
}

/** Straight-edged Path sub-paths from point lists, for the small UI icons. */
export function polygons(
  shapes: readonly (readonly (readonly [number, number])[])[],
  closed: boolean,
): string {
  return JSON.stringify(
    shapes.map((points) => ({
      closed,
      vertices: points.map(([x, y]): Vertex => ({
        x,
        y,
        handleIn: null,
        handleOut: null,
        vertexType: 'straight',
      })),
    })),
  );
}
