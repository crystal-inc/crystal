import * as Y from 'yjs';
import {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_STYLE,
  DEFAULT_FONT_WEIGHT,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import type { BaseNode, TextComponent } from '@repo/engine/nodes';
import { cssToRgba, type RGBA } from '@repo/paint';
import {
  packRgbaStraight,
  type FlatTextDoc,
  type FlatTextParagraph,
  type FlatTextSpan,
} from '../delta/encodeSections';
import {
  TEXT_CONTAINER_HEADER_SIZE,
  TEXT_PARAGRAPH_HEADER_SIZE,
  TEXT_SPAN_RECORD_SIZE,
} from '../generated/deltaLayoutV2';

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

export interface FlatTextDocBuildLimit {
  readonly maxEncodedBytes: number;
  readonly maxNodes: number;
  readonly maxDepth: number;
  readonly onExceeded: (failure: FlatTextDocBuildLimitExceeded) => never;
}

export type FlatTextDocBuildLimitExceeded =
  | {
      readonly kind: 'encoded-bytes';
      readonly observedMinimumBytes: number;
    }
  | { readonly kind: 'node-count'; readonly observedNodes: number }
  | { readonly kind: 'depth'; readonly observedDepth: number };

const utf8 = new TextEncoder();

/**
 * Prove that flattening can fit before materialising PM JSON or the wire
 * buffer. The fixed record sizes mirror `measureText`; text is the only
 * variable-width field. Wrapper nodes are also counted and depth-limited even
 * though they disappear from the wire, so a list-shaped tree cannot bypass the
 * synchronous-work admission gate. The index stack avoids first allocating an
 * unbounded sibling array or recursively overflowing while proving the bound.
 * `XmlText.length` is a cheap UTF-16 lower bound, so a hostile single run is
 * rejected before `toDelta()` copies it. Exact UTF-8 accounting is only
 * performed while the document remains within the bound.
 */
function assertBoundedDocument(
  doc: Y.XmlFragment,
  limit: FlatTextDocBuildLimit,
  emptyParagraphStyle?: FlatTextEmptyParagraphStyle,
): void {
  let bytes = TEXT_CONTAINER_HEADER_SIZE;
  let attributeWorkBytes = 0;
  let nodes = 0;
  let materializedTextLowerBound = 0;

  const add = (amount: number): void => {
    bytes += amount;
    if (bytes > limit.maxEncodedBytes) {
      limit.onExceeded({
        kind: 'encoded-bytes',
        observedMinimumBytes: bytes,
      });
    }
  };

  const addAttributeWorkBytes = (amount: number): void => {
    attributeWorkBytes += amount;
    if (attributeWorkBytes > limit.maxEncodedBytes) {
      limit.onExceeded({
        kind: 'encoded-bytes',
        observedMinimumBytes: attributeWorkBytes,
      });
    }
  };

  const addAttributeString = (value: string): void => {
    // UTF-16 code units are a cheap lower bound for UTF-8 bytes. Reject an
    // obviously oversized value before allocating its encoded representation.
    if (attributeWorkBytes + value.length > limit.maxEncodedBytes) {
      limit.onExceeded({
        kind: 'encoded-bytes',
        observedMinimumBytes: attributeWorkBytes + value.length,
      });
    }
    addAttributeWorkBytes(utf8.encode(value).byteLength);
  };

  const addAttributeWork = (attributes: unknown): void => {
    const pending: unknown[] = [attributes];
    while (pending.length > 0) {
      const value = pending.pop();
      if (typeof value === 'string') {
        addAttributeString(value);
        continue;
      }
      if (Array.isArray(value)) {
        addAttributeWorkBytes(value.length);
        for (const nested of value) pending.push(nested);
        continue;
      }
      if (value === null || typeof value !== 'object') continue;
      const record = value as Record<string, unknown>;
      for (const key in record) {
        if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
        addAttributeWorkBytes(1);
        addAttributeString(key);
        pending.push(record[key]);
      }
    }
  };

  if (emptyParagraphStyle !== undefined) {
    addAttributeWork(emptyParagraphStyle);
  }

  const visit = (depth: number): void => {
    nodes += 1;
    if (nodes > limit.maxNodes) {
      limit.onExceeded({ kind: 'node-count', observedNodes: nodes });
    }
    if (depth > limit.maxDepth) {
      limit.onExceeded({ kind: 'depth', observedDepth: depth });
    }
  };

  interface Frame {
    readonly container: Y.XmlFragment | Y.XmlElement;
    readonly depth: number;
    nextIndex: number;
    paragraphSpans: number | null;
  }

  const stack: Frame[] = [
    { container: doc, depth: 0, nextIndex: 0, paragraphSpans: null },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1]!;
    if (frame.nextIndex >= frame.container.length) {
      if (frame.paragraphSpans === 0) add(TEXT_SPAN_RECORD_SIZE);
      stack.pop();
      continue;
    }

    const child = frame.container.get(frame.nextIndex);
    frame.nextIndex += 1;
    const depth = frame.depth + 1;
    visit(depth);

    if (child instanceof Y.XmlText) {
      materializedTextLowerBound += child.length;
      if (
        TEXT_CONTAINER_HEADER_SIZE + materializedTextLowerBound >
        limit.maxEncodedBytes
      ) {
        limit.onExceeded({
          kind: 'encoded-bytes',
          observedMinimumBytes:
            TEXT_CONTAINER_HEADER_SIZE + materializedTextLowerBound,
        });
      }
      if (
        frame.paragraphSpans !== null &&
        child.length > 0 &&
        bytes + TEXT_SPAN_RECORD_SIZE + child.length > limit.maxEncodedBytes
      ) {
        limit.onExceeded({
          kind: 'encoded-bytes',
          observedMinimumBytes: bytes + TEXT_SPAN_RECORD_SIZE + child.length,
        });
      }
      for (const delta of child.toDelta()) {
        addAttributeWork(delta.attributes);
        if (frame.paragraphSpans === null || typeof delta.insert !== 'string') {
          continue;
        }
        frame.paragraphSpans += 1;
        add(TEXT_SPAN_RECORD_SIZE + utf8.encode(delta.insert).byteLength);
      }
      continue;
    }

    if (child instanceof Y.XmlElement) {
      addAttributeString(child.nodeName);
      // Yjs exposes no allocation-free public attribute iterator. Its backing
      // map is iterable, so use only its keys and resolve each live value via
      // the public API instead of materialising getAttributes() wholesale.
      for (const key of child._map.keys()) {
        addAttributeWorkBytes(1);
        addAttributeString(key);
        if (!child.hasAttribute(key)) continue;
        addAttributeWork(child.getAttribute(key));
      }
      const isParagraph = child.nodeName === 'paragraph';
      if (isParagraph) add(TEXT_PARAGRAPH_HEADER_SIZE);
      stack.push({
        container: child,
        depth,
        nextIndex: 0,
        paragraphSpans: isParagraph ? 0 : null,
      });
    }
  }
}

/** Map a list ancestor's bullet style to the wire `listStyle` enum value. */
function listStyleOf(
  listItem: PmNode | undefined,
  list: PmNode | undefined,
): FlatTextParagraph['listStyle'] {
  if (list === undefined) return 'none';
  // list_item's own override wins; else the parent list's style; else default.
  const itemStyle = listItem?.attrs?.listStyle;
  if (typeof itemStyle === 'string')
    return itemStyle as FlatTextParagraph['listStyle'];
  if (list.type === 'ordered_list') return 'decimal';
  const bulletStyle = list.attrs?.bulletStyle;
  return typeof bulletStyle === 'string'
    ? (bulletStyle as FlatTextParagraph['listStyle'])
    : 'dot';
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
function resolveLineHeight(value: unknown): {
  value: number;
  unit: FlatTextSpan['lineHeightUnit'];
} {
  const v = value as { unit?: string; value?: number } | undefined;
  if (v === undefined || v.unit === 'auto' || v.unit === undefined)
    return { value: 0, unit: 'auto' };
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
function resolveMarks(
  marks: PmNode['marks'],
  colorOverride?: number,
): ResolvedMarks {
  let family = DEFAULT_FONT_FAMILY;
  let weight = DEFAULT_FONT_WEIGHT;
  let italic = DEFAULT_FONT_STYLE === ('italic' as string);
  let fontSize = 16;
  let color = 0x000000ff;
  let colorOpacity = 1;
  let lineHeight: { value: number; unit: FlatTextSpan['lineHeightUnit'] } = {
    value: 0,
    unit: 'auto',
  };
  let letterSpacing: {
    value: number;
    unit: FlatTextSpan['letterSpacingUnit'];
  } = {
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
      case 'colorOpacity':
        if (typeof value === 'number' && Number.isFinite(value))
          colorOpacity = Math.max(0, Math.min(1, value));
        break;
      case 'lineHeight':
        lineHeight = resolveLineHeight(value);
        break;
      case 'letterSpacing':
        letterSpacing = resolveLetterSpacing(value);
        break;
      case 'textCase':
        if (typeof value === 'string')
          textCase = value as FlatTextSpan['textCase'];
        break;
      case 'textDecoration':
        if (typeof value === 'string')
          textDecoration = value as FlatTextSpan['textDecoration'];
        break;
      case 'textDecorationStyle':
        if (typeof value === 'string')
          decorationStyle = value as FlatTextSpan['decorationStyle'];
        break;
      case 'textDecorationColor':
        if (value !== null && value !== undefined)
          decorationColor = packColor(value, 0);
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
      color:
        (((colorOverride ?? color) & 0xffffff00) |
          Math.round(((colorOverride ?? color) & 0xff) * colorOpacity)) >>>
        0,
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
 *
 * TODO(vertical-trim): keep `leadingTrim` out of this boundary until
 * render-core can apply cap-height-to-alphabetic trimming once in canonical
 * layout. When that lands, carry the value through `FlatTextDoc` and the TEXT
 * wire header so paint, metrics, caret, selection, hit-testing and export all
 * consume the same trimmed geometry.
 */
export function flattenTextDoc(
  config: Pick<
    TextComponent,
    'autoResize' | 'verticalAlign' | 'textTruncation' | 'maxLines' | 'doc'
  >,
  internFont: (family: string, weight: number, italic: boolean) => number,
  emptyParagraphStyle?: FlatTextEmptyParagraphStyle,
  buildLimit?: FlatTextDocBuildLimit,
  colorOverride?: number,
): FlatTextDoc {
  if (buildLimit) {
    assertBoundedDocument(
      config.doc as Y.XmlFragment,
      buildLimit,
      emptyParagraphStyle,
    );
  }
  const root = textFragmentToPmJson(
    config.doc as Y.XmlFragment,
  ) as unknown as PmNode;
  const paragraphs: FlatTextParagraph[] = [];

  // `pmCursor` tracks the PM document position; position 0 is inside `doc`,
  // just before its first child (doc's own tokens are not counted).
  let pmCursor = 0;

  const walk = (
    node: PmNode,
    listItem: PmNode | undefined,
    list: PmNode | undefined,
  ): void => {
    const isDoc = node.type === 'doc';
    if (!isDoc) pmCursor += 1; // enter this block

    if (node.type === 'paragraph') {
      const attrs = node.attrs ?? {};
      const spans: FlatTextSpan[] = [];
      const paragraphContentStart = pmCursor;
      for (const inline of node.content ?? []) {
        if (inline.type === 'text') {
          const text = inline.text ?? '';
          const resolved = resolveMarks(inline.marks, colorOverride);
          spans.push({
            ...resolved.span,
            fontFamily: resolved.family,
            fontId: internFont(
              resolved.family,
              resolved.weight,
              resolved.italic,
            ),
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
        textWrapStrategy:
          attrs.textWrapStrategy === 'balance' ||
          attrs.textWrapStrategy === 'pretty'
            ? attrs.textWrapStrategy
            : 'wrap',
        listStyle: listStyleOf(listItem, list),
        paragraphSpacing:
          typeof attrs.paragraphSpacing === 'number'
            ? attrs.paragraphSpacing
            : 0,
        paragraphIndent:
          typeof attrs.paragraphIndent === 'number' ? attrs.paragraphIndent : 0,
        listLevel: list !== undefined ? 1 : 0,
        spans,
      });
    } else {
      const isList =
        node.type === 'bullet_list' || node.type === 'ordered_list';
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

/**
 * Flatten a scene TextNode with its effective node-level paint. The first
 * visible solid Fill overrides every run colour; without one, authored run
 * colours remain intact. Keeping this beside `flattenTextDoc` makes the scene
 * serializer and instance-override serializer share one compatibility rule.
 */
export function flattenTextNode(
  node: BaseNode,
  internFont: (family: string, weight: number, italic: boolean) => number,
): FlatTextDoc | undefined {
  const text = node.components.text;
  if (text === undefined) return undefined;

  const fill = node.components.fills?.fills.find(
    (candidate) => candidate.visible && candidate.paint.type === 'solid',
  );
  if (fill?.paint.type !== 'solid') return flattenTextDoc(text, internFont);

  const color = packRgbaStraight({
    ...fill.paint.color,
    a: fill.paint.color.a * fill.opacity,
  });
  return flattenTextDoc(text, internFont, undefined, undefined, color);
}
