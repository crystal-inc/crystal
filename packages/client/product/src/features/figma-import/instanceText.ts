/**
 * Whether the engine can show the text an instance makes of a label.
 *
 * An instance holds new characters without styles: they take the style of the
 * label's first ones. A style it changes goes over the whole text. What a Figma
 * text has beyond that (parts with a style of their own, list items, italics
 * the label does not have) only a layer of its own can show.
 */
import { jsonEqual } from '@repo/engine/compact';
import { convertTextContent, convertTextStyle } from './convertText';
import { buildStyledParagraphs, RUN_STYLE_FIELDS } from './convertTextRuns';
import type { FigmaNodeChange, FigmaTextData } from './parseFigFile';

/** The fields of a text layer that decide its characters and their style. */
export const TEXT_FIELDS: ReadonlySet<string> = new Set([
  'textData',
  ...RUN_STYLE_FIELDS,
]);

/** Those with a part that an instance cannot change. */
const PARTLY_FIXED_FIELDS = [
  'fontName',
  'textDecorationStyle',
  'textDecorationOffset',
  'textDecorationThickness',
  'textDecorationColor',
  'textDecorationSkipInk',
  'hyperlink',
] as const satisfies readonly (typeof RUN_STYLE_FIELDS)[number][];

type Style = Readonly<Record<string, unknown>>;

/** Neighbouring characters with one style, line breaks left out. */
interface StyledPart {
  readonly length: number;
  readonly style: Style;
}

/**
 * `from` is the label the instance starts from and `shown` the one Figma shows.
 * `isBound` says that a text property decides the characters: the engine then
 * puts them in also where they stay the same.
 */
export function canShowText(
  from: FigmaNodeChange,
  shown: FigmaNodeChange,
  isBound: boolean,
): boolean {
  if (
    isPlain(from.textData) &&
    isPlain(shown.textData) &&
    PARTLY_FIXED_FIELDS.every((field) => jsonEqual(from[field], shown[field]))
  )
    return true;

  const content = convertTextContent(shown);
  const isReplaced = isBound || content !== convertTextContent(from);
  if (isReplaced && !keepsList(from, shown)) return false;

  const before = styledParts(from);
  const drawn = isReplaced
    ? [
        {
          length: content.replaceAll('\n', '').length,
          style: before[0]?.style ?? {},
        },
      ]
    : before;
  const restyle = styleChange(from, shown);
  return jsonEqual(
    joined(
      drawn.map(({ length, style }) => ({ length, style: restyle(style) })),
    ),
    joined(styledParts(shown)),
  );
}

/** Whether a text has one style and no list at first sight; most are so. */
export function isPlain(text: FigmaTextData | undefined): boolean {
  return (
    !!text?.characters &&
    !text.styleOverrideTable?.length &&
    (text.lines ?? []).every(({ lineType = 'PLAIN' }) => lineType === 'PLAIN')
  );
}

/** What the changes of the label's own style make of the style of a part. */
function styleChange(
  from: FigmaNodeChange,
  shown: FigmaNodeChange,
): (style: Style) => Style {
  const before: Style = convertTextStyle(from);
  const changed = Object.fromEntries(
    Object.entries(convertTextStyle(shown)).filter(
      ([field, value]) => !jsonEqual(before[field], value),
    ),
  );
  const isRefilled = !jsonEqual(from.fillPaints, shown.fillPaints);
  return ({ fills, ...style }) => ({
    ...style,
    ...(fills !== undefined && !isRefilled ? { fills } : {}),
    ...changed,
  });
}

function styledParts(node: FigmaNodeChange): StyledPart[] {
  return buildStyledParagraphs(node).flatMap(({ attrs, runs }) =>
    runs.map(({ text, marks }) => ({
      length: text.length,
      style: {
        ...attrs,
        ...Object.fromEntries(
          marks.map(({ type, attrs: mark }) => [type, mark?.value]),
        ),
      },
    })),
  );
}

function joined(parts: readonly StyledPart[]): StyledPart[] {
  const result: StyledPart[] = [];
  for (const { length, style } of parts) {
    const last = result.at(-1);
    if (last && jsonEqual(last.style, style))
      result[result.length - 1] = { length: last.length + length, style };
    else if (length > 0) result.push({ length, style });
  }
  return result;
}

const PLAIN_LINE = 'PLAIN 0';

/** New characters all go in the label's first list item, or stay plain. */
function keepsList(from: FigmaNodeChange, shown: FigmaNodeChange): boolean {
  const first = listLines(from)[0] ?? PLAIN_LINE;
  const lines = listLines(shown);
  return (
    lines.every((line) => line === first) &&
    (first === PLAIN_LINE || lines.length === 1)
  );
}

function listLines({ textData }: FigmaNodeChange): string[] {
  return (
    textData?.lines?.map(
      ({ lineType = 'PLAIN', indentationLevel = 0 }) =>
        `${lineType} ${indentationLevel}`,
    ) ?? [PLAIN_LINE]
  );
}
