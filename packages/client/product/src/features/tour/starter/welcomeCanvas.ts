import { pack } from '@repo/crystal-format';
import { COBALT_FIELD_PROGRAM, cobaltFieldFill } from './cobaltField';
import { LANDING_PROGRAMS } from './landingPrograms';
import { lockup, run, text } from './markup';
import { BOARD, welcomeBoard } from './welcomeBoard';
import {
  welcomeImageKeys,
  type WelcomeImageKeys,
  type WelcomeImages,
} from './welcomeImages';
import { WELCOME_TOKENS } from './welcomeTokens';

/** The file a new account opens on: Crystal's brand, live on the canvas. */
export const WELCOME_CANVAS_NAME = 'Welcome to Crystal';

const HEADLINE_LINE = (line: string) =>
  `<p><span letterSpacing={{"unit":"percent","value":-4}} lineHeight={{"unit":"percent","value":102}}>${line}</span></p>`;

const COVER_W = 1440;
/** Board beside the cover; each frame's headline sits above its top-left (landing type, Inter). */
const BOARD_X = COVER_W + 240;

const COVER = `<Frame id="cover" name="Cover" x={0} y={0} w={${COVER_W}} h={900} fill={${cobaltFieldFill()}} layout="column" distribute="between" gap={0} padding={[56, 72, 72, 72]} wSizing="fixed" hSizing="fixed" clip={true}>
    ${lockup('cover-lockup', 30, '{brand.color.white}', '{brand.size.title}')}
    ${text('cover-line', 'Headline', { size: '{brand.size.display}', weight: '{brand.weight.semibold}', fill: '{brand.color.white}' }, HEADLINE_LINE('The design canvas') + HEADLINE_LINE('that listens.'))}
  </Frame>`;

function headline(id: string, x: number, title: string, lede: string) {
  const style = (size: string, weight: string, fill: string, y: number) => ({
    size,
    weight,
    fill,
    width: BOARD.w,
    at: [x, y] as const,
  });
  const wrap = ' autoResize="auto-height"';
  // Title (64 at 112%) at -168, lede 12 below it, and 48 clear of the frame's top.
  return `${text(`${id}-title`, 'Headline', style('{brand.size.headline}', '{brand.weight.semibold}', '{brand.color.ink}', -168), `<p>${run(title, -4, 112)}</p>`, wrap)}
  ${text(`${id}-lede`, 'Lede', style('{brand.size.lede}', '{brand.weight.regular}', '{brand.color.muted}', -84), `<p>${run(lede, -1.5, 150)}</p>`, wrap)}`;
}

const HEADLINES = [
  headline(
    'cover-headline',
    0,
    'A canvas that moves with you.',
    'The cover is a live shader. In Live mode it drifts and smudges under your pointer.',
  ),
  headline(
    'board-headline',
    BOARD_X,
    'The essentials, laid out.',
    'Every card, note and cursor below is a real layer. Select one and take it apart.',
  ),
];

/** The welcome canvas as `.crystal` text: the cover and the board side by side, each headlined. */
export function welcomeCanvasText(images: WelcomeImageKeys): string {
  return `<Crystal version="1" baseFontSize={16}>
${WELCOME_TOKENS}
<Programs>
  ${[COBALT_FIELD_PROGRAM, ...LANDING_PROGRAMS].join('\n  ')}
</Programs>
<Page id="welcome" name="Welcome">
  ${HEADLINES[0]}
  ${COVER}
  ${HEADLINES[1]}
  ${welcomeBoard(images, BOARD_X)}
</Page>
</Crystal>
`;
}

/** The welcome canvas as a `.crystal` file, its images packed in, ready for a dropped file's import. */
export function welcomeCanvasFile(images: WelcomeImages): File {
  const keys = welcomeImageKeys(images);
  const bytes = pack({
    text: welcomeCanvasText(keys),
    images: new Map(
      (Object.keys(keys) as (keyof WelcomeImageKeys)[]).map((name) => [
        keys[name],
        images[name],
      ]),
    ),
    fonts: [],
  });
  return new File([new Uint8Array(bytes)], `${WELCOME_CANVAS_NAME}.crystal`);
}
