import { pack } from '@repo/crystal-format';
import { COBALT_FIELD_PROGRAM, cobaltFieldFill } from './cobaltField';
import { LANDING_PROGRAMS } from './landingPrograms';
import { LAUNCH_FILM_PROGRAM } from './launchFilm';
import { lockup, text } from './markup';
import { KEY_TEXTURE_PROGRAM } from './keyTexture';
import { welcomeSteps } from './welcomeBoard';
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
const COVER_H = 900;

const COVER = `<Frame id="cover" name="Cover" x={0} y={0} w={${COVER_W}} h={${COVER_H}} fill={${cobaltFieldFill()}} layout="column" distribute="between" gap={0} padding={[56, 72, 72, 72]} wSizing="fixed" hSizing="fixed" clip={true}>
    ${lockup('cover-lockup', 30, '{brand.color.white}', '{brand.size.title}')}
    ${text('cover-line', 'Headline', { size: '{brand.size.display}', weight: '{brand.weight.semibold}', fill: '{brand.color.white}' }, HEADLINE_LINE('The design canvas') + HEADLINE_LINE('that listens.'))}
  </Frame>`;

/** Between the cover and the first step, and between steps. */
const FRAME_GAP = 240;

/**
 * The welcome canvas as `.crystal` text: the cover, then the numbered steps in a row. Layers lists
 * the last child first, so the frames are written in reverse to read Cover, 1, 2 there.
 */
export function welcomeCanvasText(images: WelcomeImageKeys): string {
  let x = COVER_W + FRAME_GAP;
  const steps = welcomeSteps(images).map((step) => {
    const markup = step.frame(x);
    x += step.w + FRAME_GAP;
    return markup;
  });
  return `<Crystal version="1" baseFontSize={16}>
${WELCOME_TOKENS}
<Programs>
  ${[COBALT_FIELD_PROGRAM, KEY_TEXTURE_PROGRAM, ...LANDING_PROGRAMS, LAUNCH_FILM_PROGRAM].join('\n  ')}
</Programs>
<Page id="welcome" name="Welcome">
  ${[...steps].reverse().join('\n  ')}
  ${COVER}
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
