/**
 * Measures the document's text in the fonts Crystal draws it in. A design often names a family
 * without bringing it (code copied from Paper always does), or names none; the conversion then
 * picks a catalog family (`resolveAvailableFontFamily`), and a box measured in any other font
 * comes out the wrong width. Text in a font the document declares itself is left alone.
 *
 * The faces are added to the document's font set, not to its styles: the capture embeds only
 * fonts a stylesheet declares, and these are already in the catalog.
 */
import type { CaptureHost } from '@repo/web-capture';
import { FONT_LIST } from '@/features/editor/core/fonts/fontList';
import { buildFontManifest } from '@/features/editor/core/fonts/fontManifest';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';

/** The subsets worth measuring with, as Google Fonts cuts them; other scripts fall back. */
const SUBSETS = [
  ['latin-ext', 'U+0100-02BA,U+1E00-1E9F,U+1EF2-1EFF,U+20A0-20AB,U+20AD-20C0'],
  [
    'latin',
    'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  ],
] as const;

/** Most families one design measures with. */
const MAX_FAMILIES = 500;
/** A slow or absent network costs accuracy, not the import. */
const LOAD_MS = 6_000;

interface CatalogFace {
  readonly family: string;
  readonly weight: number;
  readonly italic: boolean;
  readonly url: string;
  readonly unicodeRange: string;
}

function catalogFaces(families: ReadonlySet<string>): CatalogFace[] {
  const fonts = FONT_LIST.filter((font) => families.has(font.family)).slice(
    0,
    MAX_FAMILIES,
  );
  return buildFontManifest(fonts).entries.flatMap((entry) =>
    entry.weights.flatMap((weight) =>
      (entry.hasItalic ? [false, true] : [false]).flatMap((italic) =>
        SUBSETS.flatMap(([subset, unicodeRange]) =>
          entry.subsetUrlTemplate
            ? [
                {
                  family: entry.family,
                  weight,
                  italic,
                  unicodeRange,
                  url: entry.subsetUrlTemplate
                    .replace('{subset}', subset)
                    .replace('{weight}', String(weight))
                    .replace('{style}', italic ? 'italic' : 'normal'),
                },
              ]
            : [],
        ),
      ),
    ),
  );
}

/** Self-contained: every font stack in use that names no family the document declares. */
function undeclaredStacks(): string[] {
  const bare = (family: string) =>
    family
      .trim()
      .replace(/^["']|["']$/g, '')
      .toLowerCase();
  const declared = new Set<string>();
  document.fonts.forEach((face) => declared.add(bare(face.family)));
  const stacks = new Set<string>();
  for (const element of document.querySelectorAll('body, body *'))
    stacks.add(getComputedStyle(element).fontFamily);
  return [...stacks].filter(
    (stack) => !stack.split(',').some((family) => declared.has(bare(family))),
  );
}

/** Self-contained: puts each stack's drawn family first and waits for the faces the text uses. */
async function applyFaces({
  faces,
  drawnFamilies,
  timeoutMs,
}: {
  faces: readonly CatalogFace[];
  /** By font stack, as computed. */
  drawnFamilies: Readonly<Record<string, string>>;
  timeoutMs: number;
}): Promise<void> {
  for (const { family, weight, italic, url, unicodeRange } of faces)
    document.fonts.add(
      new FontFace(family, `url("${url}")`, {
        weight: String(weight),
        style: italic ? 'italic' : 'normal',
        unicodeRange,
      }),
    );
  // Read every stack before writing one: an element inherits what its parent is given.
  const elements = [
    ...document.querySelectorAll<HTMLElement | SVGElement>('body, body *'),
  ].map((element) => [element, getComputedStyle(element).fontFamily] as const);
  for (const [element, stack] of elements) {
    const drawn = drawnFamilies[stack];
    if (drawn)
      element.style.setProperty(
        'font-family',
        `"${drawn}", ${stack}`,
        'important',
      );
  }
  const used = new Map<string, Set<string>>();
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const element = node.parentElement;
    if (!element || !node.nodeValue?.trim()) continue;
    const { fontStyle, fontWeight, fontFamily } = getComputedStyle(element);
    const font = `${fontStyle} ${fontWeight} 16px ${fontFamily}`;
    const characters = used.get(font) ?? new Set<string>();
    for (const character of node.nodeValue) characters.add(character);
    used.set(font, characters);
  }
  await Promise.race([
    Promise.allSettled(
      [...used].map(([font, characters]) =>
        document.fonts.load(font, [...characters].join('')),
      ),
    ),
    new Promise((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

export async function loadCatalogFonts(
  host: Pick<CaptureHost, 'evaluate'>,
): Promise<void> {
  const drawnFamilies = Object.fromEntries(
    (await host.evaluate(undeclaredStacks, undefined)).map((stack) => [
      stack,
      resolveAvailableFontFamily(stack),
    ]),
  );
  const faces = catalogFaces(new Set(Object.values(drawnFamilies)));
  if (faces.length)
    await host.evaluate(applyFaces, {
      faces,
      drawnFamilies,
      timeoutMs: LOAD_MS,
    });
}
