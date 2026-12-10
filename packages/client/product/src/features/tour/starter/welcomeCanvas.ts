import { pack } from '@repo/crystal-format';
import {
  CRYSTAL_MARK_PATHS,
  CRYSTAL_MARK_SIZE,
} from '@/shared/components/CrystalMark';
import { COBALT_FIELD_PROGRAM, cobaltFieldFill } from './cobaltField';
import { WELCOME_COVER_ID } from './welcomeCover';

/** The file a new account opens on: Crystal's brand, live on the canvas. */
export const WELCOME_CANVAS_NAME = 'Welcome to Crystal';

interface Point {
  x: number;
  y: number;
}

interface Vertex extends Point {
  handleIn: Point | null;
  handleOut: Point | null;
  vertexType: 'asymmetric';
}

const round = (value: number) => Math.round(value * 100) / 100;

/** One closed shape of the mark (an `M` then cubic `C`s) as Path vertices, scaled by `k`. */
function markShape(d: string, k: number) {
  const numbers = (d.match(/-?\d*\.?\d+/g) ?? []).map(Number);
  const point = (i: number): Point => ({
    x: round((numbers[i] ?? 0) * k),
    y: round((numbers[i + 1] ?? 0) * k),
  });
  const offset = (to: Point, from: Point): Point => ({
    x: round(to.x - from.x),
    y: round(to.y - from.y),
  });
  const vertex = (at: Point, handleIn: Point | null): Vertex => ({
    ...at,
    handleIn,
    handleOut: null,
    vertexType: 'asymmetric',
  });
  const vertices = [vertex(point(0), null)];
  for (let i = 2; i + 5 < numbers.length; i += 6) {
    const previous = vertices[vertices.length - 1];
    const end = point(i + 4);
    if (previous) previous.handleOut = offset(point(i), previous);
    vertices.push(vertex(end, offset(point(i + 2), end)));
  }
  // The last point repeats the first: its incoming handle belongs to the start.
  const closing = vertices.pop();
  const first = vertices[0];
  if (closing && first) first.handleIn = closing.handleIn;
  return { closed: true, vertices };
}

function mark(id: string, size: number, fill: string): string {
  const k = size / CRYSTAL_MARK_SIZE.width;
  const subPaths = CRYSTAL_MARK_PATHS.map((d) => markShape(d, k));
  return `<Path id="${id}" name="Crystal mark" x={0} y={0} w={${Math.round(CRYSTAL_MARK_SIZE.width * k)}} h={${Math.round(CRYSTAL_MARK_SIZE.height * k)}} fill="${fill}" stroke={[]} subPaths={${JSON.stringify(subPaths)}} />`;
}

function text(
  id: string,
  name: string,
  style: { size: string; weight: string; fill: string },
  body: string,
  extra = '',
): string {
  return `<Text id="${id}" name="${name}" x={0} y={0} w={120} h={24} family="{brand.font.sans}" size="${style.size}" weight="${style.weight}" fill="${style.fill}"${extra}>${body}</Text>`;
}

function lockup(id: string, markSize: number, fill: string, size: string) {
  return `<Frame id="${id}" name="Lockup" x={0} y={0} w={200} h={40} fill={[]} layout="row" gap={${Math.round(markSize * 0.35)}} padding={0} align="center">
      ${mark(`${id}-mark`, markSize, fill)}
      ${text(`${id}-word`, 'Wordmark', { size, weight: '{brand.weight.semibold}', fill }, '<span letterSpacing={{"unit":"percent","value":-3}}>Crystal</span>')}
    </Frame>`;
}

const TOKENS = `<Tokens id="brand" name="Brand">
  color brand.color { cobalt: #2A3BD6; deep: #101B6B; mist: #B3BCF4; paper: #F6F6F3; ink: #0E0F14; white: #FFFFFF; }
  fontFamily brand.font { sans: "Inter"; }
  fontSize brand.size { display: 96; lockup: 64; title: 28; label: 13; }
  fontWeight brand.weight { regular: 400; semibold: 600; }
  borderRadius brand.radius { card: 28; swatch: 20; }
</Tokens>`;

const HEADLINE_LINE = (line: string) =>
  `<p><span letterSpacing={{"unit":"percent","value":-4}} lineHeight={{"unit":"percent","value":102}}>${line}</span></p>`;

const COVER = `<Frame id="${WELCOME_COVER_ID}" name="Cover" x={0} y={0} w={1440} h={900} fill={${cobaltFieldFill()}} layout="column" distribute="between" gap={0} padding={[56, 72, 72, 72]} wSizing="fixed" hSizing="fixed" clip={true}>
    ${lockup('cover-lockup', 30, '{brand.color.white}', '{brand.size.title}')}
    ${text('cover-line', 'Headline', { size: '{brand.size.display}', weight: '{brand.weight.semibold}', fill: '{brand.color.white}' }, HEADLINE_LINE('The design canvas') + HEADLINE_LINE('that listens.'))}
  </Frame>`;

const MARK = `<Frame id="brand-mark" name="Mark" x={1520} y={0} w={900} h={900} fill={${cobaltFieldFill({ lightAngle: 140, light: 40, scale: 640, warp: 120 })}} layout="column" justify="center" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed" clip={true}>
    ${mark('brand-mark-glyph', 220, '{brand.color.white}')}
  </Frame>`;

const lockupCard = (
  id: string,
  name: string,
  y: number,
  background: string,
  ink: string,
) =>
  `<Frame id="${id}" name="${name}" x={2500} y={${y}} w={640} h={430} fill="${background}" radius="{brand.radius.card}" layout="row" justify="center" align="center" gap={0} padding={0} wSizing="fixed" hSizing="fixed">
    ${lockup(`${id}-lockup`, 56, ink, '{brand.size.lockup}')}
  </Frame>`;

const SWATCHES = [
  { key: 'cobalt', label: 'Cobalt', hex: '#2A3BD6', ink: 'white' },
  { key: 'deep', label: 'Deep', hex: '#101B6B', ink: 'white' },
  { key: 'mist', label: 'Mist', hex: '#B3BCF4', ink: 'ink' },
  { key: 'paper', label: 'Paper', hex: '#F6F6F3', ink: 'ink' },
  { key: 'ink', label: 'Ink', hex: '#0E0F14', ink: 'white' },
] as const;

const PALETTE = `<Frame id="palette" name="Palette" x={0} y={980} w={1440} h={260} fill={[]} layout="row" gap={16} padding={0} wSizing="fixed" hSizing="fixed">
    ${SWATCHES.map(({ key, label, hex, ink }) => {
      const fill = `{brand.color.${ink}}`;
      // Paper is the page's own tone: a hairline keeps its edge.
      const edge =
        key === 'paper'
          ? ' stroke="#E4E4DF" strokeWidth={1} strokeAlign="inside"'
          : '';
      return `<Frame id="swatch-${key}" name="${label}" x={0} y={0} w={276} h={260} sizeW="fill" sizeH="fill" wSizing="fixed" hSizing="fixed" fill="{brand.color.${key}}" radius="{brand.radius.swatch}" layout="column" justify="end" gap={2} padding={20}${edge}>
      ${text(`swatch-${key}-name`, 'Name', { size: '{brand.size.label}', weight: '{brand.weight.semibold}', fill }, `<span>${label}</span>`)}
      ${text(`swatch-${key}-hex`, 'Hex', { size: '{brand.size.label}', weight: '{brand.weight.regular}', fill }, `<span>${hex}</span>`, ' opacity={0.7}')}
    </Frame>`;
    }).join('\n    ')}
  </Frame>`;

/** The welcome canvas as `.crystal` text: a cover, the mark, both lockups and the palette. */
export function welcomeCanvasText(): string {
  return `<Crystal version="1" baseFontSize={16}>
${TOKENS}
<Programs>
  ${COBALT_FIELD_PROGRAM}
</Programs>
<Page id="welcome" name="Welcome">
  ${COVER}
  ${MARK}
  ${lockupCard('lockup-light', 'Lockup — light', 0, '{brand.color.paper}', '{brand.color.ink}')}
  ${lockupCard('lockup-dark', 'Lockup — dark', 470, '{brand.color.deep}', '{brand.color.white}')}
  ${PALETTE}
</Page>
</Crystal>
`;
}

/** The welcome canvas as a `.crystal` file, ready for the import a dropped file takes. */
export function welcomeCanvasFile(): File {
  const bytes = pack({
    text: welcomeCanvasText(),
    images: new Map(),
    fonts: [],
  });
  return new File([new Uint8Array(bytes)], `${WELCOME_CANVAS_NAME}.crystal`);
}
