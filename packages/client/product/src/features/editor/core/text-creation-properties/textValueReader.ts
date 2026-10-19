import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type { Mark, Node as PMNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textSchema,
  type BaseNode,
  type LetterSpacingValue,
  type LineHeightValue,
  type ListKind,
} from '@repo/engine/nodes';
import { BLACK, cssToRgba, isRGBA, rgbaToHex8, type RGBA } from '@repo/paint';
import {
  MIXED,
  reduceToMixed,
  type WithMixed,
} from '@/features/editor/core/utils/mixed';

export type TextFieldValue<T> = WithMixed<T>;

type AutoResize = 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';
type VerticalAlign = 'top' | 'middle' | 'bottom';
type HorizontalAlign = 'left' | 'center' | 'right';
type LeadingTrim = 'none' | 'cap-height';
type TextTruncation = 'none' | 'ending';
type ListStyle = ListKind;

export type TextNodeReadMode =
  | { kind: 'whole' }
  | { kind: 'range'; from: number; to: number }
  | { kind: 'cursor'; pos: number };

export interface TextValueRead {
  exists: true;
  autoResize: TextFieldValue<AutoResize>;
  verticalAlign: TextFieldValue<VerticalAlign>;
  maxLines: TextFieldValue<number | null>;
  leadingTrim: TextFieldValue<LeadingTrim>;
  textTruncation: TextFieldValue<TextTruncation>;
  listStyle: TextFieldValue<ListStyle>;
  textAlign: TextFieldValue<HorizontalAlign>;
  paragraphSpacing: TextFieldValue<number>;
  fontSize: TextFieldValue<number>;
  fontFamily: TextFieldValue<string>;
  fontWeight: TextFieldValue<number>;
  /** Run colour as a lower-case `#rrggbbaa`, so equal colours compare equal
   *  however their marks spell them. */
  color: TextFieldValue<string>;
  /** Run colour opacity, 0–1 (the `colorOpacity` mark). */
  colorOpacity: TextFieldValue<number>;
  lineHeight: TextFieldValue<LineHeightValue>;
  letterSpacing: TextFieldValue<LetterSpacingValue>;
  textDecoration: TextFieldValue<string>;
  textCase: TextFieldValue<string>;
}

export interface TextMarkSource {
  readonly value: unknown;
  readonly tokenRef: string | null;
}

export interface ActiveTextValueSource {
  readonly doc: PMNode;
  readonly cursorMarks?: readonly Mark[];
}

const DEFAULT_LINE_HEIGHT = DEFAULT_TEXT_CREATION_PROPERTIES.lineHeight;
const DEFAULT_LETTER_SPACING = DEFAULT_TEXT_CREATION_PROPERTIES.letterSpacing;
/** What an unmarked run paints — the schema's `color` / `colorOpacity` defaults. */
const DEFAULT_TEXT_COLOR = rgbaToHex8(
  readColor(textSchema.marks.color.spec.attrs?.value?.default) ?? BLACK,
);
const SCHEMA_COLOR_OPACITY: unknown =
  textSchema.marks.colorOpacity.spec.attrs?.value?.default;
const DEFAULT_TEXT_COLOR_OPACITY =
  typeof SCHEMA_COLOR_OPACITY === 'number' ? SCHEMA_COLOR_OPACITY : 1;

/** A `color` mark value normalised to `#rrggbbaa`; unreadable values paint the default. */
function normalizeTextColor(value: unknown): string {
  const rgba = readColor(value);
  return rgba ? rgbaToHex8(rgba) : DEFAULT_TEXT_COLOR;
}

function readColor(value: unknown): RGBA | undefined {
  return typeof value === 'string'
    ? cssToRgba(value)
    : isRGBA(value)
      ? value
      : undefined;
}

/** A `colorOpacity` mark value clamped to 0–1, as the renderer applies it. */
function normalizeTextColorOpacity(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : DEFAULT_TEXT_COLOR_OPACITY;
}

export function lineHeightValuesEqual(
  left: LineHeightValue,
  right: LineHeightValue,
): boolean {
  if (left.unit !== right.unit) return false;
  if (left.unit === 'auto') return true;
  return right.unit !== 'auto' && left.value === right.value;
}

export function letterSpacingValuesEqual(
  left: LetterSpacingValue,
  right: LetterSpacingValue,
): boolean {
  return left.unit === right.unit && left.value === right.value;
}

export function readTextMarkSources(
  marks: readonly Mark[],
): ReadonlyMap<string, TextMarkSource> {
  const sources = new Map<string, TextMarkSource>();
  for (const mark of marks) {
    const tokenRef =
      typeof mark.attrs.tokenRef === 'string' ? mark.attrs.tokenRef : null;
    sources.set(mark.type.name, {
      value: mark.attrs.value,
      tokenRef,
    });
  }
  return sources;
}

function sourceValue<T>(
  sources: ReadonlyMap<string, TextMarkSource>,
  key: string,
  fallback: T,
): T {
  const source = sources.get(key);
  return source === undefined ? fallback : (source.value as T);
}

function visitTextRun(
  node: PMNode,
  pos: number,
  visit: (marks: readonly Mark[], pos: number) => void,
): void {
  if (node.type === textSchema.nodes.text) visit(node.marks, pos);
}

export function walkTextRuns(
  doc: PMNode,
  mode: TextNodeReadMode,
  visit: (marks: readonly Mark[], pos: number) => void,
): void {
  if (mode.kind === 'range') {
    doc.nodesBetween(mode.from, mode.to, (node, pos) => {
      visitTextRun(node, pos, visit);
    });
    return;
  }
  if (mode.kind === 'cursor') {
    const marks = resolveTextMarksAt(doc, mode.pos);
    if (marks !== null) {
      visit(marks, Math.max(0, Math.min(mode.pos, doc.content.size)));
    }
    return;
  }
  doc.descendants((node, pos) => visitTextRun(node, pos, visit));
}

export function resolveTextMarksAt(
  doc: PMNode,
  pos: number,
): readonly Mark[] | null {
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  try {
    return doc.resolve(clamped).marks();
  } catch {
    return null;
  }
}

/**
 * Effective run marks at a live PM cursor. The ordinary left-hand character
 * wins, except at the beginning of a text block where the first character to
 * the right wins. An empty document has no neighbouring run, so its explicit
 * stored marks are the only meaningful typing style.
 */
export function resolveActiveTextEditorMarks(
  state: EditorState,
): readonly Mark[] {
  const resolved = state.selection.$from;
  if (state.storedMarks !== null) return state.storedMarks;
  if (state.doc.textContent.length > 0) {
    if (resolved.nodeBefore?.isText) return resolved.nodeBefore.marks;
    if (resolved.nodeAfter?.isText) return resolved.nodeAfter.marks;
  }
  return resolved.marks();
}

function visitParagraph(
  node: PMNode,
  visit: (paragraph: PMNode) => void,
): boolean {
  if (node.type !== textSchema.nodes.paragraph) return true;
  visit(node);
  return false;
}

export function walkTextParagraphs(
  doc: PMNode,
  mode: TextNodeReadMode,
  visit: (paragraph: PMNode) => void,
): void {
  if (mode.kind === 'range') {
    doc.nodesBetween(mode.from, mode.to, (node) => visitParagraph(node, visit));
    return;
  }
  if (mode.kind === 'cursor') {
    const paragraph = resolveTextParagraphAt(doc, mode.pos);
    if (paragraph) visit(paragraph);
    return;
  }
  doc.descendants((node) => visitParagraph(node, visit));
}

export function resolveTextParagraphAt(
  doc: PMNode,
  pos: number,
): PMNode | null {
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  let resolved;
  try {
    resolved = doc.resolve(clamped);
  } catch {
    return null;
  }
  for (let depth = resolved.depth; depth >= 0; depth -= 1) {
    const node = resolved.node(depth);
    if (node.type === textSchema.nodes.paragraph) return node;
  }
  return null;
}

function readListStyles(doc: PMNode, mode: TextNodeReadMode): ListStyle[] {
  const listStyles: ListStyle[] = [];
  const pushAt = (pos: number) => {
    let resolved;
    try {
      resolved = doc.resolve(pos);
    } catch {
      listStyles.push('none');
      return;
    }

    if (
      resolved.depth < 2 ||
      resolved.node(resolved.depth - 1).type !== textSchema.nodes.list_item
    ) {
      listStyles.push('none');
      return;
    }

    const listNode = resolved.node(resolved.depth - 2);
    if (listNode.type === textSchema.nodes.bullet_list) {
      listStyles.push('bullet');
    } else if (listNode.type === textSchema.nodes.ordered_list) {
      listStyles.push('ordered');
    } else {
      listStyles.push('none');
    }
  };

  if (mode.kind === 'cursor') {
    pushAt(Math.max(0, Math.min(mode.pos, doc.content.size)));
    return listStyles;
  }

  const visit = (node: PMNode, pos: number) => {
    if (node.type !== textSchema.nodes.paragraph) return;
    pushAt(pos + 1);
    return false;
  };

  if (mode.kind === 'range') {
    doc.nodesBetween(mode.from, mode.to, visit);
  } else {
    doc.descendants(visit);
  }
  return listStyles;
}

function fallbackRead(
  autoResize: AutoResize,
  verticalAlign: VerticalAlign,
  maxLines: number | null,
  leadingTrim: LeadingTrim,
  textTruncation: TextTruncation,
): TextValueRead {
  return {
    exists: true,
    autoResize,
    verticalAlign,
    maxLines,
    leadingTrim,
    textTruncation,
    listStyle: 'none',
    textAlign: DEFAULT_TEXT_CREATION_PROPERTIES.horizontalAlignment,
    paragraphSpacing: 0,
    fontSize: DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
    fontFamily: DEFAULT_TEXT_CREATION_PROPERTIES.fontFamily,
    fontWeight: DEFAULT_TEXT_CREATION_PROPERTIES.fontWeight,
    color: DEFAULT_TEXT_COLOR,
    colorOpacity: DEFAULT_TEXT_COLOR_OPACITY,
    lineHeight: DEFAULT_LINE_HEIGHT,
    letterSpacing: DEFAULT_LETTER_SPACING,
    textDecoration: 'none',
    textCase: 'none',
  };
}

export function readTextNodeValues(
  node: BaseNode,
  mode: TextNodeReadMode,
  activeSource?: ActiveTextValueSource,
): TextValueRead | null {
  const text = node.components.text;
  if (!text) return null;

  const autoResize = text.autoResize ?? 'auto-width';
  const verticalAlign = text.verticalAlign ?? 'top';
  const maxLines = text.maxLines ?? null;
  const leadingTrim = text.leadingTrim ?? 'none';
  const textTruncation = text.textTruncation ?? 'none';
  const fallback = fallbackRead(
    autoResize,
    verticalAlign,
    maxLines,
    leadingTrim,
    textTruncation,
  );

  let doc: PMNode;
  if (activeSource) {
    doc = activeSource.doc;
  } else {
    try {
      doc = textSchema.nodeFromJSON(yXmlFragmentToProsemirrorJSON(text.doc));
    } catch {
      return fallback;
    }
  }

  const textAligns: HorizontalAlign[] = [];
  const paragraphSpacings: number[] = [];
  walkTextParagraphs(doc, mode, (paragraph) => {
    if (
      paragraph.attrs.textAlign === 'left' ||
      paragraph.attrs.textAlign === 'center' ||
      paragraph.attrs.textAlign === 'right'
    ) {
      textAligns.push(paragraph.attrs.textAlign);
    }
    if (typeof paragraph.attrs.paragraphSpacing === 'number') {
      paragraphSpacings.push(paragraph.attrs.paragraphSpacing);
    }
  });

  const fontSizes: number[] = [];
  const fontFamilies: string[] = [];
  const fontWeights: number[] = [];
  const colors: string[] = [];
  const colorOpacities: number[] = [];
  const lineHeights: LineHeightValue[] = [];
  const letterSpacings: LetterSpacingValue[] = [];
  const textDecorations: string[] = [];
  const textCases: string[] = [];

  const readMarks = (marks: readonly Mark[]) => {
    const sources = readTextMarkSources(marks);
    fontSizes.push(
      sourceValue(
        sources,
        'fontSize',
        DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
      ),
    );
    fontFamilies.push(
      sourceValue(
        sources,
        'fontFamily',
        DEFAULT_TEXT_CREATION_PROPERTIES.fontFamily,
      ),
    );
    fontWeights.push(
      sourceValue(
        sources,
        'fontWeight',
        DEFAULT_TEXT_CREATION_PROPERTIES.fontWeight,
      ),
    );
    colors.push(
      normalizeTextColor(sourceValue(sources, 'color', DEFAULT_TEXT_COLOR)),
    );
    colorOpacities.push(
      normalizeTextColorOpacity(
        sourceValue(sources, 'colorOpacity', DEFAULT_TEXT_COLOR_OPACITY),
      ),
    );
    lineHeights.push(sourceValue(sources, 'lineHeight', DEFAULT_LINE_HEIGHT));
    letterSpacings.push(
      sourceValue(sources, 'letterSpacing', DEFAULT_LETTER_SPACING),
    );
    textDecorations.push(sourceValue(sources, 'textDecoration', 'none'));
    textCases.push(sourceValue(sources, 'textCase', 'none'));
  };
  if (mode.kind === 'cursor' && activeSource?.cursorMarks) {
    readMarks(activeSource.cursorMarks);
  } else {
    walkTextRuns(doc, mode, readMarks);
  }

  return {
    exists: true,
    autoResize,
    verticalAlign,
    maxLines,
    leadingTrim,
    textTruncation,
    listStyle: reduceToMixed(readListStyles(doc, mode), 'none'),
    textAlign: reduceToMixed(
      textAligns,
      DEFAULT_TEXT_CREATION_PROPERTIES.horizontalAlignment,
    ),
    paragraphSpacing: reduceToMixed(paragraphSpacings, 0),
    fontSize: reduceToMixed(
      fontSizes,
      DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
    ),
    fontFamily: reduceToMixed(
      fontFamilies,
      DEFAULT_TEXT_CREATION_PROPERTIES.fontFamily,
    ),
    fontWeight: reduceToMixed(
      fontWeights,
      DEFAULT_TEXT_CREATION_PROPERTIES.fontWeight,
    ),
    color: reduceToMixed(colors, DEFAULT_TEXT_COLOR),
    colorOpacity: reduceToMixed(colorOpacities, DEFAULT_TEXT_COLOR_OPACITY),
    lineHeight: reduceToMixed(
      lineHeights,
      DEFAULT_LINE_HEIGHT,
      lineHeightValuesEqual,
    ),
    letterSpacing: reduceToMixed(
      letterSpacings,
      DEFAULT_LETTER_SPACING,
      letterSpacingValuesEqual,
    ),
    textDecoration: reduceToMixed(textDecorations, 'none'),
    textCase: reduceToMixed(textCases, 'none'),
  };
}

function reduceField<T>(
  reads: readonly TextValueRead[],
  select: (read: TextValueRead) => TextFieldValue<T>,
  fallback: T,
  equal: (left: T, right: T) => boolean = Object.is,
): TextFieldValue<T> {
  if (reads.length === 0) return fallback;
  const first = select(reads[0]);
  if (first === MIXED) return MIXED;

  for (let index = 1; index < reads.length; index += 1) {
    const next = select(reads[index]);
    if (next === MIXED || !equal(first, next)) return MIXED;
  }
  return first;
}

export function reduceTextNodeValues(
  reads: readonly TextValueRead[],
): TextValueRead | null {
  if (reads.length === 0) return null;
  if (reads.length === 1) return reads[0];

  return {
    exists: true,
    autoResize: reduceField(reads, (read) => read.autoResize, 'auto-width'),
    verticalAlign: reduceField(reads, (read) => read.verticalAlign, 'top'),
    maxLines: reduceField(reads, (read) => read.maxLines, null),
    leadingTrim: reduceField(reads, (read) => read.leadingTrim, 'none'),
    textTruncation: reduceField(reads, (read) => read.textTruncation, 'none'),
    listStyle: reduceField(reads, (read) => read.listStyle, 'none'),
    textAlign: reduceField(
      reads,
      (read) => read.textAlign,
      DEFAULT_TEXT_CREATION_PROPERTIES.horizontalAlignment,
    ),
    paragraphSpacing: reduceField(reads, (read) => read.paragraphSpacing, 0),
    fontSize: reduceField(
      reads,
      (read) => read.fontSize,
      DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
    ),
    fontFamily: reduceField(
      reads,
      (read) => read.fontFamily,
      DEFAULT_TEXT_CREATION_PROPERTIES.fontFamily,
    ),
    fontWeight: reduceField(
      reads,
      (read) => read.fontWeight,
      DEFAULT_TEXT_CREATION_PROPERTIES.fontWeight,
    ),
    color: reduceField(reads, (read) => read.color, DEFAULT_TEXT_COLOR),
    colorOpacity: reduceField(
      reads,
      (read) => read.colorOpacity,
      DEFAULT_TEXT_COLOR_OPACITY,
    ),
    lineHeight: reduceField(
      reads,
      (read) => read.lineHeight,
      DEFAULT_LINE_HEIGHT,
      lineHeightValuesEqual,
    ),
    letterSpacing: reduceField(
      reads,
      (read) => read.letterSpacing,
      DEFAULT_LETTER_SPACING,
      letterSpacingValuesEqual,
    ),
    textDecoration: reduceField(reads, (read) => read.textDecoration, 'none'),
    textCase: reduceField(reads, (read) => read.textCase, 'none'),
  };
}
