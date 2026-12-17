import { hexToRgba, solidFill, type Fill } from '@repo/paint';
import { asPureReference } from '@repo/engine/tokens';
import { lowerRichTextReferences } from './richTextReferences';
import { fillsFromAttrValue, fillsToAttrValue } from '../model/attrs';
import type { CrystalAttrValue, CrystalTextDoc } from '../model/types';
import { canonicalizeAttributeValue } from '../model/numbers';
import { sameCanonical } from '../model/canonical';
import { SILENT_PRECISION, type PrecisionPolicy } from '../model/precision';
import { readTag } from './tokenizer';
import {
  expandFontAttr,
  joinFont,
  printLetterSpacing,
  printLineHeight,
  readTypographyValue,
  type FontParts,
} from './agentDialect/typography';
import {
  escapeText,
  printAttrValue,
  unescapeText,
  type TextDialect,
} from './values';

type Mark = {
  type: string;
  attrs: { value: unknown; tokenRef: string | null; inlineSource?: string };
};
type Run = { type: 'text'; text: string; marks?: Mark[] };
type Paragraph = {
  type: 'paragraph';
  attrs: {
    textAlign: string;
    paragraphSpacing: number;
    paragraphIndent: number;
    textWrapStrategy?: 'balance' | 'pretty';
  };
  content?: Run[];
};
type ListItem = {
  type: 'list_item';
  attrs: { listStyle: string | null; listSpacing: number };
  content: Block[];
};
type BulletList = {
  type: 'bullet_list';
  attrs: { bulletStyle: string };
  content: ListItem[];
};
type OrderedList = {
  type: 'ordered_list';
  attrs: { order: number };
  content: ListItem[];
};
type Block = Paragraph | BulletList | OrderedList;
type Doc = { type: 'doc'; content: Block[] };

const MARK_ORDER = [
  'fontSize',
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'fills',
  'lineHeight',
  'letterSpacing',
  'textDecoration',
  'textCase',
  'textDecorationStyle',
  'textDecorationOffset',
  'textDecorationThickness',
  'textDecorationColor',
  'textDecorationSkipInk',
  'hyperlink',
] as const;

/** span attribute ⇄ mark type; `<attr>Ref` carries `tokenRef`. */
const SPAN_ATTRS: readonly (readonly [string, (typeof MARK_ORDER)[number]])[] =
  [
    ['size', 'fontSize'],
    ['family', 'fontFamily'],
    ['weight', 'fontWeight'],
    ['style', 'fontStyle'],
    ['fill', 'fills'],
    ['lineHeight', 'lineHeight'],
    ['letterSpacing', 'letterSpacing'],
    ['decoration', 'textDecoration'],
    ['case', 'textCase'],
    ['decorationStyle', 'textDecorationStyle'],
    ['decorationOffset', 'textDecorationOffset'],
    ['decorationThickness', 'textDecorationThickness'],
    ['decorationColor', 'textDecorationColor'],
    ['skipInk', 'textDecorationSkipInk'],
    ['link', 'hyperlink'],
  ];
const MARK_TO_SPAN = new Map(SPAN_ATTRS.map(([attr, mark]) => [mark, attr]));
const SPAN_TO_MARK = new Map(SPAN_ATTRS);

const PARAGRAPH_DEFAULTS = {
  textAlign: 'left',
  paragraphSpacing: 0,
  paragraphIndent: 0,
};

export function emptyTextDoc(): CrystalTextDoc {
  return {
    type: 'doc',
    content: [{ type: 'paragraph', attrs: { ...PARAGRAPH_DEFAULTS } }],
  } as CrystalTextDoc;
}

// ── canonical form ──────────────────────────────────────────────

function marksEqual(a: Mark[] | undefined, b: Mark[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

function canonicalMarks(
  marks: unknown,
  policy: PrecisionPolicy,
): Mark[] | undefined {
  if (!Array.isArray(marks) || marks.length === 0) return undefined;
  const out = (marks as { type: string; attrs?: Record<string, unknown> }[])
    .filter((m) => (MARK_ORDER as readonly string[]).includes(m.type))
    .map((m) => ({
      type: m.type,
      attrs: {
        value: canonicalizeAttributeValue(
          (m.attrs?.value ?? null) as CrystalAttrValue,
          policy.forTextFormat(m.type),
        ),
        tokenRef:
          m.type === 'fills'
            ? null
            : ((m.attrs?.tokenRef as string | null | undefined) ?? null),
      },
    }))
    .sort(
      (a, b) =>
        MARK_ORDER.indexOf(a.type as never) -
        MARK_ORDER.indexOf(b.type as never),
    );
  return out.length ? out : undefined;
}

function canonicalRuns(
  content: unknown,
  policy: PrecisionPolicy,
): Run[] | undefined {
  if (!Array.isArray(content)) return undefined;
  const runs: Run[] = [];
  for (const raw of content as {
    type: string;
    text?: string;
    marks?: unknown;
  }[]) {
    if (raw.type !== 'text' || typeof raw.text !== 'string' || raw.text === '')
      continue;
    const marks = canonicalMarks(raw.marks, policy);
    const last = runs[runs.length - 1];
    if (last && marksEqual(last.marks, marks)) last.text += raw.text;
    else
      runs.push(
        marks
          ? { type: 'text', text: raw.text, marks }
          : { type: 'text', text: raw.text },
      );
  }
  return runs.length ? runs : undefined;
}

function canonicalParagraph(
  raw: {
    attrs?: Record<string, unknown>;
    content?: unknown;
  },
  policy: PrecisionPolicy,
): Paragraph {
  const attrs = raw.attrs ?? {};
  const paragraph: Paragraph = {
    type: 'paragraph',
    attrs: {
      textAlign:
        typeof attrs.textAlign === 'string'
          ? attrs.textAlign
          : PARAGRAPH_DEFAULTS.textAlign,
      paragraphSpacing:
        typeof attrs.paragraphSpacing === 'number'
          ? canonicalizeAttributeValue(
              attrs.paragraphSpacing,
              policy.forTextFormat('paragraphSpacing'),
            )
          : 0,
      paragraphIndent:
        typeof attrs.paragraphIndent === 'number'
          ? canonicalizeAttributeValue(
              attrs.paragraphIndent,
              policy.forTextFormat('paragraphIndent'),
            )
          : 0,
      ...(attrs.textWrapStrategy === 'balance' ||
      attrs.textWrapStrategy === 'pretty'
        ? { textWrapStrategy: attrs.textWrapStrategy }
        : {}),
    },
  };
  const content = canonicalRuns(raw.content, policy);
  if (content) paragraph.content = content;
  return paragraph;
}

function canonicalBlock(
  raw: {
    type: string;
    attrs?: Record<string, unknown>;
    content?: unknown;
  },
  policy: PrecisionPolicy,
): Block | null {
  if (raw.type === 'paragraph') return canonicalParagraph(raw, policy);
  if (raw.type === 'bullet_list' || raw.type === 'ordered_list') {
    const items: ListItem[] = [];
    for (const item of (Array.isArray(raw.content) ? raw.content : []) as {
      type: string;
      attrs?: Record<string, unknown>;
      content?: unknown;
    }[]) {
      if (item.type !== 'list_item') continue;
      const blocks = (
        (Array.isArray(item.content) ? item.content : []) as { type: string }[]
      )
        .map((block) => canonicalBlock(block, policy))
        .filter((b): b is Block => b !== null);
      if (blocks.length === 0 || blocks[0]!.type !== 'paragraph')
        blocks.unshift({ type: 'paragraph', attrs: { ...PARAGRAPH_DEFAULTS } });
      items.push({
        type: 'list_item',
        attrs: {
          listStyle:
            typeof item.attrs?.listStyle === 'string'
              ? item.attrs.listStyle
              : null,
          listSpacing:
            typeof item.attrs?.listSpacing === 'number'
              ? canonicalizeAttributeValue(
                  item.attrs.listSpacing,
                  policy.forTextFormat('listSpacing'),
                )
              : 0,
        },
        content: blocks,
      });
    }
    if (items.length === 0) return null;
    return raw.type === 'bullet_list'
      ? {
          type: 'bullet_list',
          attrs: {
            bulletStyle:
              typeof raw.attrs?.bulletStyle === 'string'
                ? raw.attrs.bulletStyle
                : 'dot',
          },
          content: items,
        }
      : {
          type: 'ordered_list',
          attrs: {
            order:
              typeof raw.attrs?.order === 'number'
                ? canonicalizeAttributeValue(
                    raw.attrs.order,
                    policy.forTextFormat('order'),
                  )
                : 1,
          },
          content: items,
        };
  }
  return null;
}

/** Canonical numeric precision, defaults and mark order; merges identical runs and drops empty `content`. */
export function canonicalizeTextDoc(doc: unknown): CrystalTextDoc {
  return canonicalizeNodeText(doc);
}

export function canonicalizeNodeText(
  doc: unknown,
  policy: PrecisionPolicy = SILENT_PRECISION,
): CrystalTextDoc {
  const raw = (doc ?? {}) as { content?: unknown };
  const blocks = (
    (Array.isArray(raw.content) ? raw.content : []) as { type: string }[]
  )
    .map((block) => canonicalBlock(block, policy))
    .filter((b): b is Block => b !== null);
  if (blocks.length === 0) return emptyTextDoc();
  return { type: 'doc', content: blocks } as CrystalTextDoc;
}

// ── print ───────────────────────────────────────────────────────

/** Mark types a Text states for all its content in the agent syntax, with their attribute. */
const LIFTED_MARKS: readonly (readonly [string, string])[] = [
  ['fontSize', 'size'],
  ['fontFamily', 'family'],
  ['fontWeight', 'weight'],
  ['lineHeight', 'lineHeight'],
  ['letterSpacing', 'letterSpacing'],
];

/**
 * Plain typography values (`size`, `family`, `weight`, `lineHeight`, `letterSpacing`, `fill`
 * as stored) in their agent spelling: the `font` shorthand where it states them exactly,
 * units on line height and letter spacing, `fill="none"`. Every value reads back to itself
 * through `readAgentTypography`; one without an exact spelling stays as it is.
 */
export function agentTypographyAttrs(
  values: Readonly<Record<string, CrystalAttrValue>>,
): Record<string, CrystalAttrValue> {
  const out: Record<string, CrystalAttrValue> = { ...values };
  const spelled = (
    attr: 'lineHeight' | 'letterSpacing',
    spell: (value: CrystalAttrValue) => string | null,
  ): string | null => {
    const value = values[attr];
    const text = value === undefined ? null : spell(value);
    return text !== null && exactRead(attr, text, value!) ? text : null;
  };
  const lineHeight = spelled('lineHeight', printLineHeight);
  if (lineHeight !== null) out.lineHeight = lineHeight;
  const letterSpacing = spelled('letterSpacing', printLetterSpacing);
  if (letterSpacing !== null) out.letterSpacing = letterSpacing;
  if (Array.isArray(values.fill) && values.fill.length === 0) out.fill = 'none';
  const { size, family, weight } = values;
  if (
    typeof size !== 'number' ||
    typeof family !== 'string' ||
    !exactRead('size', `${size}px`, size)
  )
    return out;
  const parts: FontParts = {
    ...(typeof weight === 'number' &&
    exactRead('weight', String(weight), weight)
      ? { weight: String(weight) }
      : {}),
    size: `${size}px`,
    ...(lineHeight !== null && lineHeight !== 'auto' ? { lineHeight } : {}),
    family,
  };
  const font = joinFont(parts);
  if (font === null) return out;
  delete out.size;
  delete out.family;
  if (parts.weight !== undefined) delete out.weight;
  if (parts.lineHeight !== undefined) delete out.lineHeight;
  return { font, ...out };
}

function exactRead(
  attr: string,
  text: string,
  value: CrystalAttrValue,
): boolean {
  const read = readTypographyValue(attr, text);
  return (
    read !== undefined && 'value' in read && sameCanonical(read.value, value)
  );
}

/**
 * The agent syntax's Text: each typography mark every run carries with one plain value
 * (no Token) taken off the runs and stated once, as the Text's own attribute. Exact:
 * the dialect gives a Text's typography to every run without that mark, which puts each
 * lifted mark back on every run. `doc` comes back unchanged when nothing is common.
 */
export function liftTextTypography(doc: CrystalTextDoc): {
  doc: CrystalTextDoc;
  attrs: Record<string, CrystalAttrValue>;
} {
  const runs: Run[] = [];
  const visit = (block: Block): void => {
    if (block.type === 'paragraph') runs.push(...(block.content ?? []));
    else for (const item of block.content) item.content.forEach(visit);
  };
  (doc as unknown as Doc).content.forEach(visit);
  const attrs: Record<string, CrystalAttrValue> = {};
  if (runs.length === 0) return { doc, attrs };
  const lifted = new Set<string>();
  for (const [type, attr] of LIFTED_MARKS) {
    const first = runs[0]!.marks?.find((mark) => mark.type === type);
    if (!first || first.attrs.tokenRef !== null) continue;
    const value = JSON.stringify(first.attrs.value);
    const common = runs.every((run) =>
      run.marks?.some(
        (mark) =>
          mark.type === type &&
          mark.attrs.tokenRef === null &&
          mark.attrs.inlineSource === undefined &&
          JSON.stringify(mark.attrs.value) === value,
      ),
    );
    if (!common) continue;
    lifted.add(type);
    attrs[attr] = first.attrs.value as CrystalAttrValue;
  }
  if (lifted.size === 0) return { doc, attrs };
  const strip = (block: Block): Block => {
    if (block.type === 'paragraph') {
      if (!block.content) return block;
      return {
        ...block,
        content: block.content.map((run) => {
          const marks = run.marks?.filter((mark) => !lifted.has(mark.type));
          return marks?.length
            ? { ...run, marks }
            : { type: 'text', text: run.text };
        }),
      };
    }
    return {
      ...block,
      content: block.content.map((item) => ({
        ...item,
        content: item.content.map(strip),
      })),
    } as Block;
  };
  return {
    doc: {
      type: 'doc',
      content: (doc as unknown as Doc).content.map(strip),
    } as unknown as CrystalTextDoc,
    attrs,
  };
}

function printRun(run: Run, dialect: TextDialect): string {
  let inner = escapeText(run.text);
  const spanAttrs: string[] = [];
  const agentValues: Record<string, CrystalAttrValue> = {};
  const wrappers: string[] = [];
  for (const mark of run.marks ?? []) {
    const plain = mark.attrs.tokenRef === null;
    if (plain && mark.type === 'fontWeight' && mark.attrs.value === 700)
      wrappers.push('b');
    else if (
      plain &&
      mark.type === 'fontStyle' &&
      mark.attrs.value === 'italic'
    )
      wrappers.push('i');
    else if (
      plain &&
      mark.type === 'textDecoration' &&
      mark.attrs.value === 'underline'
    )
      wrappers.push('u');
    else if (
      plain &&
      mark.type === 'textDecoration' &&
      mark.attrs.value === 'strike'
    )
      wrappers.push('s');
    else if (
      plain &&
      mark.type === 'textDecoration' &&
      mark.attrs.value === 'underline-strike'
    )
      wrappers.push('u', 's');
    else {
      const attr = MARK_TO_SPAN.get(mark.type as never)!;
      if (dialect === 'agent' && plain) {
        agentValues[attr] =
          mark.type === 'fills'
            ? fillsToAttrValue(mark.attrs.value as Fill[])
            : (mark.attrs.value as CrystalAttrValue);
        continue;
      }
      spanAttrs.push(
        `${attr}=${printAttrValue(mark.type === 'fills' ? fillsToAttrValue(mark.attrs.value as Fill[]) : (mark.attrs.value as CrystalAttrValue), dialect)}`,
      );
      if (mark.attrs.tokenRef !== null)
        spanAttrs.push(
          `${attr}Ref=${printAttrValue(mark.attrs.tokenRef, dialect)}`,
        );
    }
  }
  if (dialect === 'agent') {
    const spelled = Object.entries(agentTypographyAttrs(agentValues)).map(
      ([attr, value]) => `${attr}=${printAttrValue(value, dialect)}`,
    );
    spanAttrs.unshift(...spelled);
  }
  if (spanAttrs.length) inner = `<span ${spanAttrs.join(' ')}>${inner}</span>`;
  for (const tag of wrappers.reverse()) inner = `<${tag}>${inner}</${tag}>`;
  return inner;
}

/**
 * `spacing` the Text states for every paragraph (the agent syntax's `paragraphSpacing`):
 * a paragraph prints its own only where it differs. 0 in v1, where there is none.
 */
type InheritedSpacing = number;

function printParagraphAttrs(
  p: Paragraph,
  dialect: TextDialect,
  spacing: InheritedSpacing,
): string {
  const parts: string[] = [];
  if (p.attrs.textAlign !== 'left')
    parts.push(`align=${printAttrValue(p.attrs.textAlign, dialect)}`);
  if (p.attrs.paragraphSpacing !== spacing)
    parts.push(`spacing=${printAttrValue(p.attrs.paragraphSpacing, dialect)}`);
  if (p.attrs.paragraphIndent !== 0)
    parts.push(`indent=${printAttrValue(p.attrs.paragraphIndent, dialect)}`);
  if (p.attrs.textWrapStrategy)
    parts.push(`wrap=${printAttrValue(p.attrs.textWrapStrategy, dialect)}`);
  return parts.length ? ` ${parts.join(' ')}` : '';
}

function printBlock(
  block: Block,
  inList: boolean,
  dialect: TextDialect,
  spacing: InheritedSpacing,
): string {
  if (block.type === 'paragraph') {
    const inner = (block.content ?? [])
      .map((run) => printRun(run, dialect))
      .join('');
    const attrs = printParagraphAttrs(block, dialect, spacing);
    return inList && attrs === '' ? inner : `<p${attrs}>${inner}</p>`;
  }
  const items = block.content
    .map((item) => {
      const parts: string[] = [];
      if (item.attrs.listStyle !== null)
        parts.push(`style=${printAttrValue(item.attrs.listStyle, dialect)}`);
      if (item.attrs.listSpacing !== 0)
        parts.push(
          `spacing=${printAttrValue(item.attrs.listSpacing, dialect)}`,
        );
      // The unwrapped (no `<p>`) paragraph shorthand is only unambiguous when it is the
      // SOLE block in the list item, parsing recovers at most one implicit leading
      // paragraph from raw `<li>` text, so a second sibling block (even an empty
      // default-attrs paragraph) must always be explicitly wrapped or it is lost on parse.
      const only = item.content.length === 1 ? item.content[0]! : null;
      const inner = only
        ? printBlock(only, true, dialect, spacing)
        : item.content
            .map((b) => printBlock(b, false, dialect, spacing))
            .join('');
      return `<li${parts.length ? ` ${parts.join(' ')}` : ''}>${inner}</li>`;
    })
    .join('');
  return block.type === 'bullet_list'
    ? `<ul${block.attrs.bulletStyle === 'dot' ? '' : ` style=${printAttrValue(block.attrs.bulletStyle, dialect)}`}>${items}</ul>`
    : `<ol${block.attrs.order === 1 ? '' : ` start=${printAttrValue(block.attrs.order, dialect)}`}>${items}</ol>`;
}

/**
 * The markup for `doc`; `dialect` spells its attribute values (see `printAttrValue`).
 * `paragraphSpacing` is the agent syntax's Text-level value (`textParagraphSpacing`): a
 * paragraph states `spacing` only where its own differs from it.
 */
export function printRichText(
  doc: CrystalTextDoc,
  dialect: TextDialect = 'v1',
  paragraphSpacing: number = 0,
): string {
  const { content } = doc as unknown as Doc;
  const only = content.length === 1 ? content[0]! : null;
  if (
    only &&
    only.type === 'paragraph' &&
    printParagraphAttrs(only, dialect, paragraphSpacing) === ''
  )
    return (only.content ?? []).map((run) => printRun(run, dialect)).join('');
  return content
    .map((block) => printBlock(block, false, dialect, paragraphSpacing))
    .join('');
}

// ── parse ───────────────────────────────────────────────────────

const BLOCK_TAGS = new Set(['p', 'ul', 'ol', 'li']);
const INLINE_TAGS = new Set(['b', 'i', 'u', 's', 'span']);

interface Frame {
  tag: string;
  attrs: Record<string, CrystalAttrValue>;
  runs: Run[];
  blocks: Block[];
  items: ListItem[];
  marks: Mark[];
}

/** Whitespace runs containing a newline are indentation: dropped at the edges, one space inside. Plain spaces are content. */
function collapse(text: string, atStart: boolean, atEnd: boolean): string {
  let out = text;
  if (atStart) out = out.replace(/^[ \t]*\n[ \t\n]*/, '');
  if (atEnd) out = out.replace(/[ \t]*\n[ \t\n]*$/, '');
  return out.replace(/[ \t]*\n[ \t\n]*/g, ' ');
}

/** One problem in text content: `expected` / `got` when it is a value the reader refused. */
export interface RichTextProblem {
  readonly message: string;
  readonly expected?: string;
  readonly got?: string;
}

/**
 * The agent spelling of span typography (`font`, units, CSS keywords, `fill="none"`) as the
 * v1 attributes it stands for. `scope` names the element in messages.
 */
function readAgentTypography(
  written: Record<string, CrystalAttrValue>,
  problems: RichTextProblem[],
  scope: string,
): Record<string, CrystalAttrValue> {
  const expanded = expandFontAttr(written);
  for (const error of expanded.errors)
    problems.push({
      message: `${scope}: ${error.error}`,
      expected: error.expected,
      got: error.got,
    });
  const attrs = expanded.attrs;
  for (const [attr, value] of Object.entries(attrs)) {
    if (attr === 'fill' && value === 'none') {
      attrs[attr] = [];
      continue;
    }
    const read = readTypographyValue(attr, value);
    if (read === undefined) continue;
    if ('value' in read) attrs[attr] = read.value;
    else {
      problems.push({
        message: `${scope}: ${read.error}`,
        expected: read.expected,
        got: read.got,
      });
      delete attrs[attr];
    }
  }
  return attrs;
}

function marksFromSpan(
  written: Record<string, CrystalAttrValue>,
  problems: RichTextProblem[],
  dialect: TextDialect = 'v1',
  scope = 'span',
): Mark[] {
  const errors = {
    push: (message: string) => problems.push({ message }),
  };
  const attrs =
    dialect === 'agent'
      ? readAgentTypography(written, problems, scope)
      : written;
  const marks: Mark[] = [];
  for (const [attr, value] of Object.entries(attrs)) {
    if (attr === 'fillRef') {
      errors.push(
        `${scope}: use a range Fill binding on the Text node instead of fillRef`,
      );
      continue;
    }
    if (attr.endsWith('Ref')) continue;
    const type = SPAN_TO_MARK.get(attr);
    if (!type) {
      errors.push(`${scope}: unknown attribute "${attr}"`);
      continue;
    }
    const ref = attrs[`${attr}Ref`];
    const inline =
      typeof value === 'string' &&
      value.trim().startsWith('{') &&
      asPureReference(value) !== null;
    if (inline && ref !== undefined) {
      errors.push(`${scope}: ${attr} reference conflicts with ${attr}Ref`);
      continue;
    }
    const defaults: Record<string, unknown> = {
      fontSize: 16,
      fontFamily: 'Inter',
      fontWeight: 400,
      lineHeight: { unit: 'auto' },
      letterSpacing: { unit: 'px', value: 0 },
      textCase: 'none',
      textDecoration: 'none',
      fills: [solidFill(hexToRgba('#000000'))],
    };
    if (inline && !(type in defaults)) {
      errors.push(`${scope}: ${attr} does not support token references`);
      continue;
    }
    const parsed =
      type === 'fills' && !inline ? fillsFromAttrValue(value) : null;
    if (parsed?.error !== undefined) {
      if (dialect === 'agent')
        problems.push({
          message: `${scope}: ${parsed.error}`,
          expected: SPAN_FILL_EXPECTED,
          got: typeof value === 'string' ? value : JSON.stringify(value),
        });
      else errors.push(`${scope}: ${parsed.error}`);
      continue;
    }
    marks.push({
      type,
      attrs: {
        value: inline ? defaults[type] : (parsed?.fills ?? value),
        tokenRef:
          inline && type !== 'fills'
            ? asPureReference(value as string)
            : typeof ref === 'string'
              ? ref
              : null,
        ...(inline ? { inlineSource: value as string } : {}),
      },
    });
  }
  return marks;
}

const SPAN_FILL_EXPECTED = '"#rrggbb[aa]", {[…fills]} or "none"';

/** `block` with every run that lacks one of `textMarks`' types given that mark. */
function withTextMarks(block: Block, textMarks: readonly Mark[]): void {
  if (block.type !== 'paragraph') {
    for (const item of block.content)
      for (const child of item.content) withTextMarks(child, textMarks);
    return;
  }
  for (const run of block.content ?? []) {
    const own = run.marks ?? [];
    const added = textMarks
      .filter((mark) => !own.some((m) => m.type === mark.type))
      .map((mark) => ({ ...mark, attrs: { ...mark.attrs } }));
    if (added.length) run.marks = [...own, ...added];
  }
}

/**
 * `doc` with every run stating `values` (span attributes: `size`, `family`, …, read in
 * `dialect`), each replacing the run's own mark of that type: one plain value for the whole
 * Text, as the inspector writes it when it overrides one property of a Text style.
 */
export function withTextRunValues(
  doc: CrystalTextDoc,
  values: Readonly<Record<string, CrystalAttrValue>>,
  dialect: TextDialect = 'v1',
): { doc: CrystalTextDoc; problems: RichTextProblem[] } {
  const problems: RichTextProblem[] = [];
  const marks = marksFromSpan({ ...values }, problems, dialect, 'Text');
  if (marks.length === 0) return { doc, problems };
  const types = new Set(marks.map((mark) => mark.type));
  const visit = (block: Block): Block => {
    if (block.type !== 'paragraph')
      return {
        ...block,
        content: block.content.map((item) => ({
          ...item,
          content: item.content.map(visit),
        })),
      } as Block;
    if (!block.content) return block;
    return {
      ...block,
      content: block.content.map((run) => ({
        ...run,
        marks: [
          ...(run.marks ?? []).filter((mark) => !types.has(mark.type)),
          ...marks.map((mark) => ({ ...mark, attrs: { ...mark.attrs } })),
        ],
      })),
    };
  };
  const source = doc as unknown as Doc;
  return {
    doc: canonicalizeTextDoc({ ...source, content: source.content.map(visit) }),
    problems,
  };
}

function inlineMarks(tag: string): Mark[] {
  switch (tag) {
    case 'b':
      return [{ type: 'fontWeight', attrs: { value: 700, tokenRef: null } }];
    case 'i':
      return [
        { type: 'fontStyle', attrs: { value: 'italic', tokenRef: null } },
      ];
    case 'u':
      return [
        {
          type: 'textDecoration',
          attrs: { value: 'underline', tokenRef: null },
        },
      ];
    case 's':
      return [
        { type: 'textDecoration', attrs: { value: 'strike', tokenRef: null } },
      ];
    default:
      return [];
  }
}

/** `<u><s>` (or `<s><u>`) nesting folds into one `underline-strike` mark. */
function mergeMarks(outer: Mark[], inner: Mark[]): Mark[] {
  const out = [...outer];
  for (const mark of inner) {
    const existing = out.findIndex((m) => m.type === mark.type);
    if (existing === -1) {
      out.push(mark);
      continue;
    }
    const a = out[existing]!.attrs.value;
    const b = mark.attrs.value;
    if (
      mark.type === 'textDecoration' &&
      a !== b &&
      ['underline', 'strike'].includes(String(a)) &&
      ['underline', 'strike'].includes(String(b))
    ) {
      out[existing] = {
        type: 'textDecoration',
        attrs: { value: 'underline-strike', tokenRef: null },
      };
    } else out[existing] = mark;
  }
  return out;
}

export function parseRichText(
  raw: string,
  lenient: boolean,
  fallback?: CrystalTextDoc,
  fallbackFills?: readonly Fill[],
  dialect: TextDialect = 'v1',
  textAttrs: Readonly<Record<string, CrystalAttrValue>> = {},
  /** The agent dialect's Text-level `paragraphSpacing`: every paragraph without its own `spacing` takes it. */
  textParagraphSpacing: number = 0,
): {
  doc: CrystalTextDoc;
  errors: string[];
  /** `errors` again, each with the value it refused when it is one. */
  problems: RichTextProblem[];
  bindings?: Record<string, CrystalAttrValue>;
} {
  const problems: RichTextProblem[] = [];
  const errors = {
    push: (...messages: string[]) => {
      for (const message of messages) problems.push({ message });
    },
  };
  // Typography a Text states for its whole content: every run without the mark takes it.
  const textMarks =
    Object.keys(textAttrs).length === 0
      ? []
      : marksFromSpan({ ...textAttrs }, problems, dialect, 'Text');
  let afterBreak = false;
  const root: Frame = {
    tag: 'root',
    attrs: {},
    runs: [],
    blocks: [],
    items: [],
    marks: [],
  };
  const stack: Frame[] = [root];
  let pos = 0;
  let textStart = 0;
  const top = () => stack[stack.length - 1]!;

  const flushText = (end: number, atEnd: boolean): void => {
    const frame = top();
    const chunk = collapse(
      raw.slice(textStart, end),
      frame.runs.length === 0 || afterBreak,
      atEnd,
    );
    afterBreak = false;
    if (chunk !== '')
      frame.runs.push(
        frame.marks.length
          ? {
              type: 'text',
              text: unescapeText(chunk),
              // Lowering token references assigns per-run attrs; inherited marks must not alias.
              marks: frame.marks.map((mark) => ({
                ...mark,
                attrs: { ...mark.attrs },
              })),
            }
          : { type: 'text', text: unescapeText(chunk) },
      );
  };
  const closeParagraph = (frame: Frame): Paragraph => {
    const p: Paragraph = {
      type: 'paragraph',
      attrs: {
        textAlign:
          typeof frame.attrs.align === 'string' ? frame.attrs.align : 'left',
        paragraphSpacing:
          typeof frame.attrs.spacing === 'number'
            ? frame.attrs.spacing
            : textParagraphSpacing,
        paragraphIndent:
          typeof frame.attrs.indent === 'number' ? frame.attrs.indent : 0,
        ...(frame.attrs.wrap === 'balance' || frame.attrs.wrap === 'pretty'
          ? { textWrapStrategy: frame.attrs.wrap }
          : {}),
      },
    };
    if (frame.runs.length) p.content = frame.runs;
    return p;
  };
  const closeFrame = (): void => {
    const frame = stack.pop()!;
    const parent = top();
    if (INLINE_TAGS.has(frame.tag)) parent.runs.push(...frame.runs);
    else if (frame.tag === 'p') parent.blocks.push(closeParagraph(frame));
    else if (frame.tag === 'li') {
      const blocks =
        frame.runs.length || frame.blocks.length === 0
          ? [closeParagraph({ ...frame, attrs: {} }), ...frame.blocks]
          : frame.blocks;
      parent.items.push({
        type: 'list_item',
        attrs: {
          listStyle:
            typeof frame.attrs.style === 'string' ? frame.attrs.style : null,
          listSpacing:
            typeof frame.attrs.spacing === 'number' ? frame.attrs.spacing : 0,
        },
        content: blocks,
      });
    } else if (frame.tag === 'ul')
      parent.blocks.push({
        type: 'bullet_list',
        attrs: {
          bulletStyle:
            typeof frame.attrs.style === 'string' ? frame.attrs.style : 'dot',
        },
        content: frame.items,
      });
    else if (frame.tag === 'ol')
      parent.blocks.push({
        type: 'ordered_list',
        attrs: {
          order: typeof frame.attrs.start === 'number' ? frame.attrs.start : 1,
        },
        content: frame.items,
      });
  };

  while (pos < raw.length) {
    if (raw[pos] !== '<') {
      pos += 1;
      continue;
    }
    const tag = readTag(raw, pos, lenient, dialect);
    if (!tag) {
      pos += 1;
      continue;
    }
    const lineBreak = dialect === 'agent' && tag.name === 'br';
    flushText(
      pos,
      tag.kind !== 'open' || BLOCK_TAGS.has(tag.name) || lineBreak,
    );
    for (const error of tag.errors)
      problems.push({
        message: error.message,
        ...(error.expected === undefined ? {} : { expected: error.expected }),
        ...(error.got === undefined ? {} : { got: error.got }),
      });
    if (lineBreak && tag.kind !== 'close') {
      // The agent dialect's `<br>` / `<br/>`: a line break inside the paragraph, as `&#10;`.
      const frame = top();
      frame.runs.push(
        frame.marks.length
          ? {
              type: 'text',
              text: '\n',
              marks: frame.marks.map((mark) => ({
                ...mark,
                attrs: { ...mark.attrs },
              })),
            }
          : { type: 'text', text: '\n' },
      );
      pos = tag.end;
      textStart = pos;
      afterBreak = true;
      if (tag.truncated) break;
      continue;
    }
    if (tag.kind === 'close') {
      let depth = -1;
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index]!.tag === tag.name) {
          depth = index;
          break;
        }
      }
      if (depth === -1) errors.push(`unexpected </${tag.name}>`);
      else {
        while (stack.length - 1 > depth) {
          errors.push(`unclosed <${top().tag}>`);
          closeFrame();
        }
        closeFrame();
      }
    } else if (INLINE_TAGS.has(tag.name)) {
      const marks = mergeMarks(
        top().marks,
        tag.name === 'span'
          ? marksFromSpan(tag.attrs, problems, dialect)
          : inlineMarks(tag.name),
      );
      stack.push({
        tag: tag.name,
        attrs: tag.attrs,
        runs: [],
        blocks: [],
        items: [],
        marks,
      });
      if (tag.kind === 'selfClose') closeFrame();
    } else if (BLOCK_TAGS.has(tag.name)) {
      stack.push({
        tag: tag.name,
        attrs: tag.attrs,
        runs: [],
        blocks: [],
        items: [],
        marks: [],
      });
      if (tag.kind === 'selfClose') closeFrame();
    } else {
      errors.push(`unknown tag <${tag.name}> in text`);
    }
    pos = tag.end;
    textStart = pos;
    if (tag.truncated) break;
  }
  flushText(Math.min(pos, raw.length), true);
  while (stack.length > 1) {
    errors.push(`unclosed <${top().tag}>`);
    closeFrame();
  }
  const messages = (): string[] => problems.map((problem) => problem.message);
  if (!lenient && problems.length)
    return { doc: emptyTextDoc(), errors: messages(), problems };
  // An empty Text still holds one paragraph; with a Text-level spacing it carries it.
  const blocks: Block[] =
    root.runs.length || (root.blocks.length === 0 && textParagraphSpacing !== 0)
      ? [closeParagraph({ ...root, attrs: {} }), ...root.blocks]
      : root.blocks;
  if (textMarks.length)
    for (const block of blocks) withTextMarks(block, textMarks);
  const lowered = lowerRichTextReferences(
    { type: 'doc', content: blocks } as CrystalTextDoc,
    fallback,
    fallbackFills,
  );
  errors.push(...lowered.errors);
  return {
    doc: canonicalizeTextDoc(lowered.doc),
    errors: messages(),
    problems,
    bindings: lowered.bindings,
  };
}
