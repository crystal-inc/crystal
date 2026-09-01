import type * as Y from 'yjs';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_STYLE,
  DEFAULT_FONT_WEIGHT,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import type { TextComponent } from '@repo/engine/nodes';
import { cssToRgba, type RGBA } from '@repo/paint';
import { packRgbaStraight } from '../delta/encodeSections';
import type { FlatTextDoc, FlatTextParagraph, FlatTextSpan } from '../delta/encodeSections';

/**
 * Flatten a text node's container config + `Y.XmlFragment` doc into the wire's
 * {@link FlatTextDoc} — the shape the v2 encoder consumes. This is the one
 * place the render-core boundary touches ProseMirror/Yjs for text: it reads the
 * PM-JSON via the engine's `textFragmentToPmJson`, resolves marks-absent runs
 * to the engine font defaults, and accumulates each run's source PM position
 * (`pmStart`, code units) so editor read-backs can map a PM position to a wire
 * span. Font tuples are interned to a compact `fontId` by the caller-supplied
 * `internFont` (the same intern cascade the serializer uses for asset ids).
 */

/** Minimal PM-JSON node shape (mirror of `collectParagraphs`'s `Block`). */
interface PmNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PmNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

/** A run's resolved typography, derived from its marks + inherited defaults. */
interface ResolvedMarks {
  family: string;
  weight: number;
  italic: boolean;
  span: Omit<FlatTextSpan, 'fontId' | 'pmStart' | 'text'>;
}

/**
 * The typing style a paragraph with NO runs is measured and painted at.
 *
 * An empty ProseMirror paragraph carries no run marks — PM keeps the pending
 * style in the editor's `storedMarks`, not in the document — so the only style
 * this function could otherwise resolve for it is the engine defaults. That is
 * the right answer for every paragraph except the one the caret is sitting in:
 * a node created by clicking with a 30px typing size must size to a 30px line
 * on its FIRST frame, before any character exists to carry the mark.
 *
 * Optional, and supplied only by a caller that actually knows the caret's
 * style (Scene Geometry, for the one locally edited node). Everything else
 * omits it and gets the engine defaults, which is what a blank line between
 * two paragraphs should be measured at.
 */
export interface FlatTextEmptyParagraphStyle {
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly italic: boolean;
  readonly fontSize: number;
  /** Tagged `LineHeightValue` — `{ unit: 'auto' | 'px' | 'percent', value? }`. */
  readonly lineHeight: unknown;
}

/** Map a list ancestor's bullet style to the wire `listStyle` enum value. */
function listStyleOf(listItem: PmNode | undefined, list: PmNode | undefined): FlatTextParagraph['listStyle'] {
  if (list === undefined) return 'none';
  // list_item's own override wins; else the parent list's style; else default.
  const itemStyle = listItem?.attrs?.listStyle;
  if (typeof itemStyle === 'string') return itemStyle as FlatTextParagraph['listStyle'];
  if (list.type === 'ordered_list') return 'decimal';
  const bulletStyle = list.attrs?.bulletStyle;
  return typeof bulletStyle === 'string' ? (bulletStyle as FlatTextParagraph['listStyle']) : 'dot';
}

/** 0xRRGGBBAA from a color mark value (CSS string or an RGBA object), or fallback. */
function packColor(value: unknown, fallback: number): number {
  if (typeof value === 'string') {
    const rgba = cssToRgba(value);
    return rgba !== undefined ? packRgbaStraight(rgba) : fallback;
  }
  if (value !== null && typeof value === 'object') {
    return packRgbaStraight(value as RGBA);
  }
  return fallback;
}

/** Tagged line-height value → (value, unit) for the wire. */
function resolveLineHeight(value: unknown): { value: number; unit: FlatTextSpan['lineHeightUnit'] } {
  const v = value as { unit?: string; value?: number } | undefined;
  if (v === undefined || v.unit === 'auto' || v.unit === undefined) return { value: 0, unit: 'auto' };
  if (v.unit === 'px') return { value: v.value ?? 0, unit: 'px' };
  return { value: v.value ?? 0, unit: 'percent' };
}

/** Tagged letter-spacing value → (value, unit) for the wire. */
function resolveLetterSpacing(value: unknown): {
  value: number;
  unit: FlatTextSpan['letterSpacingUnit'];
} {
  const v = value as { unit?: string; value?: number } | undefined;
  if (v === undefined) return { value: 0, unit: 'px' };
  if (v.unit === 'percent') return { value: v.value ?? 0, unit: 'percent' };
  return { value: v.value ?? 0, unit: 'px' };
}

/** Resolve a text run's marks to a full per-span value set + the font tuple. */
function resolveMarks(marks: PmNode['marks']): ResolvedMarks {
  let family = DEFAULT_FONT_FAMILY;
  let weight = DEFAULT_FONT_WEIGHT;
  let italic = DEFAULT_FONT_STYLE === ('italic' as string);
  let fontSize = 16;
  let color = 0x000000ff;
  let lineHeight: { value: number; unit: FlatTextSpan['lineHeightUnit'] } = { value: 0, unit: 'auto' };
  let letterSpacing: { value: number; unit: FlatTextSpan['letterSpacingUnit'] } = {
    value: 0,
    unit: 'px',
  };
  let textCase: FlatTextSpan['textCase'] = 'none';
  let textDecoration: FlatTextSpan['textDecoration'] = 'none';
  let decorationStyle: FlatTextSpan['decorationStyle'] = null;
  let decorationColor: FlatTextSpan['decorationColor'] = null;
  let decorationThickness: FlatTextSpan['decorationThickness'] = null;
  let decorationOffset: FlatTextSpan['decorationOffset'] = null;

  for (const mark of marks ?? []) {
    const value = mark.attrs?.value;
    switch (mark.type) {
      case 'fontFamily':
        if (typeof value === 'string' && value.length > 0) family = value;
        break;
      case 'fontWeight':
        if (typeof value === 'number') weight = value;
        break;
      case 'fontStyle':
        if (typeof value === 'string') italic = value === 'italic';
        break;
      case 'fontSize':
        if (typeof value === 'number') fontSize = value;
        break;
      case 'color':
        color = packColor(value, color);
        break;
      case 'lineHeight':
        lineHeight = resolveLineHeight(value);
        break;
      case 'letterSpacing':
        letterSpacing = resolveLetterSpacing(value);
        break;
      case 'textCase':
        if (typeof value === 'string') textCase = value as FlatTextSpan['textCase'];
        break;
      case 'textDecoration':
        if (typeof value === 'string') textDecoration = value as FlatTextSpan['textDecoration'];
        break;
      case 'textDecorationStyle':
        if (typeof value === 'string') decorationStyle = value as FlatTextSpan['decorationStyle'];
        break;
      case 'textDecorationColor':
        if (value !== null && value !== undefined) decorationColor = packColor(value, 0);
        break;
      case 'textDecorationThickness':
        if (typeof value === 'number') decorationThickness = value;
        break;
      case 'textDecorationOffset':
        if (typeof value === 'number') decorationOffset = value;
        break;
      default:
        break;
    }
  }

  return {
    family,
    weight,
    italic,
    span: {
      fontSize,
      fontWeight: weight,
      color,
      letterSpacing: letterSpacing.value,
      letterSpacingUnit: letterSpacing.unit,
      lineHeight: lineHeight.value,
      lineHeightUnit: lineHeight.unit,
      fontStyle: italic ? 'italic' : 'normal',
      textCase,
      textDecoration,
      decorationStyle,
      decorationColor,
      decorationThickness,
      decorationOffset,
    },
  };
}

/**
 * The zero-length run a paragraph with no text gets, so it is measured and
 * painted as the line box its style implies rather than collapsing.
 *
 * SkParagraph sizes a paragraph containing no text from the `ParagraphStyle`
 * DEFAULT style, and render-core seeds that default from the paragraph's FIRST
 * span (`build_paragraph`, `empty_paragraph_first_line` reads `spans.first()`).
 * A paragraph that reaches the wire with `spans: []` therefore has nothing to
 * seed the default from and collapses to an unstyled 17px line — in geometry
 * AND in paint, since both read this one function. Emitting one empty-text span
 * at index 0 is what makes a click-created node sizeable on its first frame and
 * what gives a blank line between two paragraphs its real height.
 *
 * It is a real run record with an empty text slice: nothing about the wire
 * changes, and `pmStart` still points at the (empty) inline position, so a
 * read-back mapping a PM position to a span lands where it should.
 */
function emptyParagraphSpan(
  style: FlatTextEmptyParagraphStyle | undefined,
  pmStart: number,
  internFont: (family: string, weight: number, italic: boolean) => number,
): FlatTextSpan {
  const resolved = resolveMarks(undefined);
  const family = style?.fontFamily ?? resolved.family;
  const weight = style?.fontWeight ?? resolved.weight;
  const italic = style?.italic ?? resolved.italic;
  const lineHeight =
    style === undefined
      ? { value: resolved.span.lineHeight, unit: resolved.span.lineHeightUnit }
      : resolveLineHeight(style.lineHeight);
  return {
    ...resolved.span,
    fontSize: style?.fontSize ?? resolved.span.fontSize,
    fontWeight: weight,
    fontStyle: italic ? 'italic' : 'normal',
    lineHeight: lineHeight.value,
    lineHeightUnit: lineHeight.unit,
    fontId: internFont(family, weight, italic),
    pmStart,
    text: '',
  };
}

/**
 * Flatten a text node's container config + PM doc into a {@link FlatTextDoc}.
 * `internFont(family, weight, italic) → fontId` maps each run's font tuple to
 * the compact u32 the wire + `register_font` (A.4) key on.
 *
 * pmStart accumulation mirrors PM's position model exactly (see
 * `collectParagraphs`): position 0 is inside the doc node before its first
 * child; every non-doc block contributes +1 open / +1 close; text contributes
 * `text.length`. Each span's `pmStart` is the cursor at its first character.
 *
 * A paragraph with no text runs gets one synthesized zero-length run — see
 * {@link emptyParagraphSpan} and {@link FlatTextEmptyParagraphStyle}.
 */
export function flattenTextDoc(
  config: Pick<TextComponent, 'autoResize' | 'verticalAlign' | 'textTruncation' | 'maxLines' | 'doc'>,
  internFont: (family: string, weight: number, italic: boolean) => number,
  emptyParagraphStyle?: FlatTextEmptyParagraphStyle,
): FlatTextDoc {
  const root = textFragmentToPmJson(config.doc as Y.XmlFragment) as unknown as PmNode;
  const paragraphs: FlatTextParagraph[] = [];

  // `pmCursor` tracks the PM document position; position 0 is inside `doc`,
  // just before its first child (doc's own tokens are not counted).
  let pmCursor = 0;

  const walk = (node: PmNode, listItem: PmNode | undefined, list: PmNode | undefined): void => {
    const isDoc = node.type === 'doc';
    if (!isDoc) pmCursor += 1; // enter this block

    if (node.type === 'paragraph') {
      const attrs = node.attrs ?? {};
      const spans: FlatTextSpan[] = [];
      const paragraphContentStart = pmCursor;
      for (const inline of node.content ?? []) {
        if (inline.type === 'text') {
          const text = inline.text ?? '';
          const resolved = resolveMarks(inline.marks);
          spans.push({
            ...resolved.span,
            fontId: internFont(resolved.family, resolved.weight, resolved.italic),
            pmStart: pmCursor,
            text,
          });
          pmCursor += text.length;
        } else {
          pmCursor += 1; // opaque inline leaf
        }
      }
      if (spans.length === 0) {
        spans.push(
          emptyParagraphSpan(
            emptyParagraphStyle,
            paragraphContentStart,
            internFont,
          ),
        );
      }
      const align = attrs.textAlign;
      paragraphs.push({
        textAlign:
          align === 'center' || align === 'right' || align === 'justify'
            ? (align as FlatTextParagraph['textAlign'])
            : 'left',
        listStyle: listStyleOf(listItem, list),
        paragraphSpacing: typeof attrs.paragraphSpacing === 'number' ? attrs.paragraphSpacing : 0,
        paragraphIndent: typeof attrs.paragraphIndent === 'number' ? attrs.paragraphIndent : 0,
        listLevel: list !== undefined ? 1 : 0,
        spans,
      });
    } else {
      const isList = node.type === 'bullet_list' || node.type === 'ordered_list';
      const isItem = node.type === 'list_item';
      for (const child of node.content ?? []) {
        walk(child, isItem ? node : listItem, isList ? node : list);
      }
    }

    if (!isDoc) pmCursor += 1; // exit this block
  };

  walk(root, undefined, undefined);

  return {
    autoResize: config.autoResize,
    verticalAlign: config.verticalAlign,
    textTruncation: config.textTruncation,
    maxLines: config.maxLines,
    paragraphs,
  };
}
