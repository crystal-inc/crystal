import type {
  FigmaNodeChange,
  FigmaNumberValue,
  FigmaPaint,
  FigmaTextStyleOverride,
} from '../parseFigFile';
import type { ApiNode, ApiPaint, ApiTextStyle } from './figmaApiTypes';

type Paints = (paints: readonly ApiPaint[]) => FigmaPaint[];

/** Figma works "Auto" out per font, and answers what came of it; only a set height is kept. */
function lineHeight(style: ApiTextStyle): FigmaNumberValue | undefined {
  if (style.lineHeightUnit === 'FONT_SIZE_%')
    return style.lineHeightPercentFontSize === undefined
      ? undefined
      : { value: style.lineHeightPercentFontSize, units: 'PERCENT' };
  const auto =
    style.lineHeightUnit === undefined ||
    (style.lineHeightUnit === 'INTRINSIC_%' &&
      Math.abs((style.lineHeightPercent ?? 100) - 100) < 0.01);
  return auto || style.lineHeightPx === undefined
    ? undefined
    : { value: style.lineHeightPx, units: 'PIXELS' };
}

function textStyle(
  style: ApiTextStyle,
): Partial<FigmaNodeChange> & FigmaTextStyleOverride {
  const height = lineHeight(style);
  return {
    fontSize: style.fontSize,
    ...(style.fontFamily === undefined
      ? {}
      : {
          fontName: {
            family: style.fontFamily,
            style:
              style.fontStyle ??
              `${style.fontWeight ?? 400}${style.italic ? ' Italic' : ''}`,
            postscript: style.fontPostScriptName ?? '',
          },
        }),
    textCase: style.textCase,
    textDecoration: style.textDecoration,
    hyperlink: style.hyperlink,
    ...(height ? { lineHeight: height } : {}),
    ...(style.letterSpacing === undefined
      ? {}
      : { letterSpacing: { value: style.letterSpacing, units: 'PIXELS' } }),
  };
}

const FONT_FIELDS = [
  'fontFamily',
  'fontStyle',
  'fontWeight',
  'italic',
  'fontPostScriptName',
] as const;

/** A run's own fields over the text's: a font is one value there, several here. */
function runStyle(
  base: ApiTextStyle,
  run: ApiTextStyle,
  paints: Paints,
): FigmaTextStyleOverride {
  const font = FONT_FIELDS.some((field) => run[field] !== undefined)
    ? {
        fontFamily: run.fontFamily ?? base.fontFamily,
        // The text's style name says nothing about a run with a weight or a slant of its own.
        fontStyle:
          run.fontStyle ??
          (run.fontWeight === undefined && run.italic === undefined
            ? base.fontStyle
            : undefined),
        fontWeight: run.fontWeight ?? base.fontWeight,
        italic: run.italic ?? base.italic,
        fontPostScriptName: run.fontPostScriptName ?? base.fontPostScriptName,
      }
    : {};
  return {
    ...textStyle({
      ...run,
      ...font,
      lineHeightUnit:
        run.lineHeightUnit ??
        (run.lineHeightPx === undefined ? undefined : base.lineHeightUnit),
    }),
    ...(run.fills ? { fillPaints: paints(run.fills) } : {}),
  };
}

const LINE_TYPES: Readonly<Record<string, string>> = {
  ORDERED: 'ORDERED_LIST',
  UNORDERED: 'UNORDERED_LIST',
};

/** The text fields of a layer, as a `.fig` file holds them. */
export function apiTextFields(
  node: ApiNode,
  paints: Paints,
): Partial<FigmaNodeChange> {
  const { characters = '', style = {}, characterStyleOverrides: runs } = node;
  // The API counts a list's outermost level as 1, a `.fig` file as 0.
  const inLists = (node.lineIndentations ?? []).filter(
    (_, index) => (node.lineTypes?.[index] ?? 'NONE') !== 'NONE',
  );
  const outermost =
    inLists.length > 0 && inLists.every((level) => level > 0) ? 1 : 0;
  return {
    ...textStyle(style),
    textAlignHorizontal: style.textAlignHorizontal,
    textAlignVertical: style.textAlignVertical,
    textAutoResize: style.textAutoResize,
    textTruncation: style.textTruncation,
    maxLines: style.maxLines,
    paragraphSpacing: style.paragraphSpacing,
    paragraphIndent: style.paragraphIndent,
    textData: {
      characters,
      ...(runs?.length
        ? {
            // The API leaves out the zeros at the end.
            characterStyleIDs: Array.from(
              { length: characters.length },
              (_, index) => runs[index] ?? 0,
            ),
            styleOverrideTable: Object.entries(
              node.styleOverrideTable ?? {},
            ).map(([id, run]) => ({
              ...runStyle(style, run, paints),
              styleID: Number(id),
            })),
          }
        : {}),
      ...(node.lineTypes?.some((type) => type !== 'NONE')
        ? {
            lines: node.lineTypes.map((type, index) => ({
              lineType: LINE_TYPES[type] ?? 'PLAIN',
              indentationLevel: Math.max(
                0,
                (node.lineIndentations?.[index] ?? 0) - outermost,
              ),
            })),
          }
        : {}),
    },
  };
}
