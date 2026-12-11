import { pack } from '@repo/crystal-format';
import {
  CRYSTAL_MARK_PATHS,
  CRYSTAL_MARK_SIZE,
} from '@/shared/components/CrystalMark';
import { COBALT_FIELD_PROGRAM, cobaltFieldFill } from './cobaltField';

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
  fontSize brand.size { display: 96; title: 28; heading: 26; body: 17; label: 13; }
  fontWeight brand.weight { regular: 400; semibold: 600; }
  borderRadius brand.radius { card: 28; tile: 20; chip: 999; }
</Tokens>
<Tokens id="light" name="Light">
  color ui.color { surface: #F6F6F3; text: #0E0F14; muted: #5B5E6B; }
</Tokens>
<Tokens id="dark" name="Dark">
  color ui.color { surface: #16182A; text: #FFFFFF; muted: #A9AEC9; }
</Tokens>
<Themes>
  <ThemeGroup id="mode" name="Mode" active="light">
    <Theme id="light" name="Light" sets={{"brand":"enabled","light":"enabled","dark":"disabled"}} />
    <Theme id="dark" name="Dark" sets={{"brand":"enabled","light":"disabled","dark":"enabled"}} />
  </ThemeGroup>
</Themes>`;

const HEADLINE_LINE = (line: string) =>
  `<p><span letterSpacing={{"unit":"percent","value":-4}} lineHeight={{"unit":"percent","value":102}}>${line}</span></p>`;

const COVER = `<Frame id="cover" name="Cover" x={0} y={0} w={1440} h={900} fill={${cobaltFieldFill()}} layout="column" distribute="between" gap={0} padding={[56, 72, 72, 72]} wSizing="fixed" hSizing="fixed" clip={true}>
    ${lockup('cover-lockup', 30, '{brand.color.white}', '{brand.size.title}')}
    ${text('cover-line', 'Headline', { size: '{brand.size.display}', weight: '{brand.weight.semibold}', fill: '{brand.color.white}' }, HEADLINE_LINE('The design canvas') + HEADLINE_LINE('that listens.'))}
  </Frame>`;

/** A small rounded label, used for formats and sources. */
function chip(id: string, label: string, background: string, ink: string) {
  return `<Frame id="${id}" name="${label}" x={0} y={0} w={80} h={36} fill="${background}" radius="{brand.radius.chip}" layout="row" justify="center" align="center" gap={0} padding={[9, 16, 9, 16]}>
        ${text(`${id}-label`, 'Label', { size: '{brand.size.label}', weight: '{brand.weight.semibold}', fill: ink }, `<span>${label}</span>`)}
      </Frame>`;
}

function chipRow(
  id: string,
  labels: readonly string[],
  background: string,
  ink: string,
) {
  return `<Frame id="${id}" name="Row" x={0} y={0} w={300} h={36} fill={[]} layout="row" justify="center" gap={10} padding={0}>
      ${labels.map((label, i) => chip(`${id}-${i}`, label, background, ink)).join('\n      ')}
    </Frame>`;
}

const SWATCH_KEYS = ['cobalt', 'deep', 'mist', 'paper', 'ink'] as const;

const TOKENS_EXAMPLE = `<Frame id="learn-tokens-swatches" name="Swatches" x={0} y={0} w={320} h={56} fill={[]} layout="row" justify="center" gap={12} padding={0}>
      ${SWATCH_KEYS.map(
        (key) =>
          `<Frame id="learn-tokens-${key}" name="${key}" x={0} y={0} w={56} h={56} fill="{brand.color.${key}}" radius="{brand.radius.chip}" stroke="{brand.color.mist}" strokeWidth={1} strokeAlign="inside" />`,
      ).join('\n      ')}
    </Frame>
    ${chipRow('learn-tokens-themes', ['Light', 'Dark'], '{brand.color.white}', '{brand.color.ink}')}`;

const BUTTON = `<ComponentSet id="learn-button" name="Button" x={0} y={0} w={180} h={52} axes={[]} defaultVariant="learn-button-main">
      <Variant id="learn-button-main" name="Button" variant={{}} x={0} y={0} w={180} h={52} fill="{brand.color.cobalt}" radius="{brand.radius.chip}" layout="row" justify="center" align="center" gap={0} padding={[15, 28, 15, 28]}>
        ${text('learn-button-label', 'Label', { size: '{brand.size.body}', weight: '{brand.weight.semibold}', fill: '{brand.color.white}' }, '<span>Get started</span>')}
      </Variant>
    </ComponentSet>`;

const COMPONENTS_EXAMPLE = `${BUTTON}
    <Frame id="learn-components-copies" name="Copies" x={0} y={0} w={380} h={52} fill={[]} layout="row" justify="center" gap={12} padding={0}>
      <Instance id="learn-button-copy-1" name="Button" x={0} y={0} w={180} h={52} of="learn-button-main" ofSet="learn-button" />
      <Instance id="learn-button-copy-2" name="Button" x={0} y={0} w={180} h={52} of="learn-button-main" ofSet="learn-button" />
    </Frame>`;

const LAYOUT_EXAMPLE = `<Frame id="learn-layout-row" name="Row" x={0} y={0} w={320} h={96} fill="{brand.color.cobalt}" radius="{brand.radius.tile}" layout="row" align="center" gap={12} padding={16}>
      ${[72, 120, 88]
        .map(
          (w, i) =>
            `<Frame id="learn-layout-item-${i}" name="Item" x={0} y={0} w={${w}} h={64} fill="{brand.color.mist}" radius={12} />`,
        )
        .join('\n      ')}
    </Frame>`;

const IMPORT_EXAMPLE = chipRow(
  'learn-import-sources',
  ['Figma file', 'Website', '.crystal'],
  '{brand.color.white}',
  '{brand.color.ink}',
);

const EXPORT_EXAMPLE = `${chipRow('learn-export-images', ['PNG', 'JPG', 'SVG'], '{brand.color.mist}', '{brand.color.deep}')}
    ${chipRow('learn-export-more', ['PDF', 'MP4', 'HTML'], '{brand.color.mist}', '{brand.color.deep}')}`;

interface Lesson {
  key: string;
  title: string;
  body: string;
  /** The tile's paint: a token reference or a fill list. */
  tile: string;
  example: string;
}

const LESSONS: readonly (readonly Lesson[])[] = [
  [
    {
      key: 'tokens',
      title: 'Tokens and themes',
      body: 'Colors, type and radii are tokens. Change one and every use follows. A theme swaps a whole set, like light and dark.',
      tile: '"{brand.color.deep}"',
      example: TOKENS_EXAMPLE,
    },
    {
      key: 'components',
      title: 'Components',
      body: 'Design it once. Every copy updates when the main one changes.',
      tile: '"{brand.color.mist}"',
      example: COMPONENTS_EXAMPLE,
    },
    {
      key: 'shaders',
      title: 'Shaders',
      body: 'Fills written in code. They move in Live mode and can follow the cursor. The cover is one.',
      tile: `{${cobaltFieldFill({ lightAngle: 140, light: 40, scale: 640, warp: 120 })}}`,
      example: mark('brand-mark-glyph', 96, '{brand.color.white}'),
    },
  ],
  [
    {
      key: 'layout',
      title: 'Auto layout',
      body: 'Frames arrange their content in rows and columns. Gaps and padding hold as it grows.',
      tile: '"{brand.color.deep}"',
      example: LAYOUT_EXAMPLE,
    },
    {
      key: 'import',
      title: 'Import',
      body: 'Bring in Figma files and live websites as layers you can edit.',
      tile: '"{brand.color.mist}"',
      example: IMPORT_EXAMPLE,
    },
    {
      key: 'export',
      title: 'Export',
      body: 'Images, PDF, video, or working HTML, straight from the canvas.',
      tile: '"{brand.color.deep}"',
      example: EXPORT_EXAMPLE,
    },
  ],
];

const CARD_HEIGHT = 520;
const GAP = 24;

const lessonCard = ({ key, title, body, tile, example }: Lesson) =>
  `<Frame id="learn-${key}" name="${title}" x={0} y={0} w={464} h={${CARD_HEIGHT}} sizeW="fill" wSizing="fixed" hSizing="fixed" fill="{ui.color.surface}" radius="{brand.radius.card}" layout="column" gap={28} padding={16}>
    <Frame id="learn-${key}-tile" name="Example" x={0} y={0} w={432} h={300} sizeW="fill" wSizing="fixed" hSizing="fixed" fill=${tile} radius="{brand.radius.tile}" layout="column" justify="center" align="center" gap={16} padding={24} clip={true}>
    ${example}
    </Frame>
    <Frame id="learn-${key}-copy" name="Copy" x={0} y={0} w={432} h={140} sizeW="fill" fill={[]} layout="column" gap={10} padding={[0, 16, 16, 16]}>
      ${text(`learn-${key}-title`, 'Title', { size: '{brand.size.heading}', weight: '{brand.weight.semibold}', fill: '{ui.color.text}' }, `<span letterSpacing={{"unit":"percent","value":-2}}>${title}</span>`)}
      ${text(`learn-${key}-body`, 'Body', { size: '{brand.size.body}', weight: '{brand.weight.regular}', fill: '{ui.color.muted}' }, `<p><span lineHeight={{"unit":"percent","value":145}}>${body}</span></p>`, ' w={400} autoResize="auto-height" sizeW="fill"')}
    </Frame>
  </Frame>`;

const LEARN = `<Frame id="learn" name="Learn" x={0} y={980} w={1440} h={${CARD_HEIGHT * 2 + GAP}} fill={[]} layout="column" gap={${GAP}} padding={0} wSizing="fixed" hSizing="fixed">
  ${LESSONS.map(
    (row, i) =>
      `<Frame id="learn-row-${i}" name="Row" x={0} y={0} w={1440} h={${CARD_HEIGHT}} sizeW="fill" wSizing="fixed" hSizing="fixed" fill={[]} layout="row" gap={${GAP}} padding={0}>
  ${row.map(lessonCard).join('\n  ')}
  </Frame>`,
  ).join('\n  ')}
  </Frame>`;

/** The welcome canvas as `.crystal` text: a cover, then one card per thing the canvas can do. */
export function welcomeCanvasText(): string {
  return `<Crystal version="1" baseFontSize={16}>
${TOKENS}
<Programs>
  ${COBALT_FIELD_PROGRAM}
</Programs>
<Page id="welcome" name="Welcome">
  ${COVER}
  ${LEARN}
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
