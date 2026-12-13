import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  documentEquals,
  emptyDocument,
  withNode,
} from '../../../src/model/document';
import type {
  CrystalAttrValue,
  CrystalDocument,
  CrystalTextDoc,
  CrystalToken,
} from '../../../src/model/types';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import { canonicalizeTextDoc } from '../../../src/text/richText';
import { parseTokenBody } from '../../../src/text/tokensSection';
import {
  printLetterSpacing,
  printLineHeight,
} from '../../../src/text/agentDialect/typography';
import { PROPERTY_TIMEOUT_MS } from './_arbitraries';

const fragment = { pageId: 'p', parentId: null };

// Numbers as the format stores them: at most 4 decimals.
const decimal = (min: number, max: number) =>
  fc
    .integer({ min: min * 10_000, max: max * 10_000 })
    .map((n) => (n / 10_000 === 0 ? 0 : n / 10_000));

const lineHeightArb = fc.oneof(
  fc.constant({ unit: 'auto' }),
  decimal(0, 400).map((value) => ({ unit: 'px', value })),
  decimal(0, 400).map((value) => ({ unit: 'percent', value })),
);
const letterSpacingArb = fc.oneof(
  decimal(-50, 50).map((value) => ({ unit: 'px', value })),
  decimal(-50, 50).map((value) => ({ unit: 'percent', value })),
);
// Family names a shorthand must not misread: several words, digits, keywords, quotes.
const familyArb = fc.constantFrom(
  'Inter',
  'Work Sans',
  'Source Serif 4',
  '3D Grotesk',
  'Italic Sans',
  'normal',
  '"Quoted"',
  "Kim's Mono",
  '16px',
  ' Padded ',
  'a/b',
  'Inter, sans-serif',
);

const markArb = fc.oneof(
  decimal(0.5, 200).map((value) => ({ type: 'fontSize', value })),
  familyArb.map((value) => ({ type: 'fontFamily', value })),
  fc
    .oneof(fc.integer({ min: 1, max: 1000 }), fc.constant(0), decimal(1, 999))
    .map((value) => ({ type: 'fontWeight', value })),
  fc
    .constantFrom('italic', 'normal')
    .map((value) => ({ type: 'fontStyle', value })),
  lineHeightArb.map((value) => ({ type: 'lineHeight', value })),
  letterSpacingArb.map((value) => ({ type: 'letterSpacing', value })),
  fc
    .constantFrom('upper', 'lower', 'title')
    .map((value) => ({ type: 'textCase', value })),
  fc.constant({ type: 'fills', value: [] }),
);

// Some marks bound to a Token: the view must never lift those onto the Text.
const boundMarkArb = fc.oneof(
  { weight: 4, arbitrary: markArb.map((m) => ({ ...m, tokenRef: null })) },
  {
    weight: 1,
    arbitrary: markArb
      .filter((m) => m.type !== 'fills')
      .map((m) => ({ ...m, tokenRef: 'ty.bound' as string | null })),
  },
);

const runArb = fc.record({
  text: fc.oneof(
    fc.string({ minLength: 1, maxLength: 6 }),
    fc.constant('a\nb'),
  ),
  marks: fc.uniqueArray(boundMarkArb, {
    maxLength: 6,
    selector: (m) => m.type,
  }),
});

// Runs that often share marks, so the agent view lifts some onto the Text. Paragraphs may
// be empty or sit in a list, and a whole Text may have no run at all.
const textArb: fc.Arbitrary<CrystalTextDoc> = fc
  .tuple(
    fc.uniqueArray(boundMarkArb, { maxLength: 5, selector: (m) => m.type }),
    fc.array(
      fc.record({
        runs: fc.array(runArb, { maxLength: 3 }),
        list: fc.boolean(),
      }),
      { minLength: 1, maxLength: 3 },
    ),
  )
  .map(([common, paragraphs]) =>
    canonicalizeTextDoc({
      type: 'doc',
      content: paragraphs.map(({ runs, list }) => {
        const paragraph = {
          type: 'paragraph',
          attrs: {},
          content: runs.map((run) => ({
            type: 'text',
            text: run.text,
            marks: [
              ...run.marks,
              ...common.filter(
                (c) => !run.marks.some((m) => m.type === c.type),
              ),
            ].map((mark) => ({
              type: mark.type,
              attrs: { value: mark.value, tokenRef: mark.tokenRef },
            })),
          })),
        };
        return list
          ? {
              type: 'bullet_list',
              attrs: { bulletStyle: 'disc' },
              content: [
                {
                  type: 'list_item',
                  attrs: { listStyle: null, listSpacing: 0 },
                  content: [paragraph],
                },
              ],
            }
          : paragraph;
      }),
    } as unknown as CrystalTextDoc),
  );

// Whole-Text typography bound to Tokens: the view must leave such a Text's runs as they are.
const textBindArb = fc.oneof(
  { weight: 3, arbitrary: fc.constant(undefined) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      { 'text:fontSize': { source: '{ty.size}' } },
      { 'text:textCase': { source: '{ty.case}' } },
      { 'text:typography': { source: '{ty.body}' } },
    ),
  },
);

function textDocument(
  texts: readonly (readonly [CrystalTextDoc, unknown])[],
): CrystalDocument {
  let doc: CrystalDocument = {
    ...emptyDocument(),
    pages: [{ id: 'p', name: 'P' }],
  };
  texts.forEach(([text, bind], index) => {
    doc = withNode(doc, {
      id: `t${index}`,
      type: 'text',
      pageId: 'p',
      parentId: null,
      attrs: {
        name: 'Text',
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        ...(bind === undefined ? {} : { bind: bind as CrystalAttrValue }),
      },
      text,
    });
  });
  return doc;
}

const documentArb = fc
  .array(fc.tuple(textArb, textBindArb), { minLength: 1, maxLength: 3 })
  .map(textDocument);

// P1: the agent view of any typography reads back to the very same document.
it.prop([documentArb], { numRuns: 200 })(
  'parse(print(doc, { agentSyntax }), { dialect: "agent" }) is doc for any typography',
  (doc) => {
    for (const inlineReferences of [false, true]) {
      const options = { agentSyntax: 'css', inlineReferences } as const;
      const text = print(doc, options);
      const result = parse(text, { mode: 'strict', dialect: 'agent' });
      expect(result.diagnostics).toEqual([]);
      expect(documentEquals(result.doc, doc)).toBe(true);
      expect(print(result.doc, options)).toBe(text);
    }
  },
  PROPERTY_TIMEOUT_MS,
);

// P2: canonical typography text means the same read as the dialect.
it.prop([documentArb], { numRuns: 120 })(
  'parse(print(doc), { dialect: "agent" }) is parse(print(doc))',
  (doc) => {
    const text = print(doc);
    for (const mode of ['strict', 'lenient'] as const) {
      const v1 = parse(text, { mode });
      const agent = parse(text, { mode, dialect: 'agent' });
      expect(agent.diagnostics).toEqual(v1.diagnostics);
      expect(documentEquals(agent.doc, v1.doc)).toBe(true);
    }
  },
  PROPERTY_TIMEOUT_MS,
);

function spanMarks(attr: string): unknown {
  const result = parse(
    `<Text id="t" x={0} y={0} w={1} h={1}><span ${attr}>a</span></Text>`,
    {
      mode: 'strict',
      dialect: 'agent',
      fragment,
    },
  );
  expect(result.diagnostics).toEqual([]);
  return result.doc.nodes.get('t')!.text;
}

// P3: a CSS spelling lowers to exactly the value its JSON form states.
it.prop([lineHeightArb, letterSpacingArb])(
  'unit spellings lower to the same marks as JSON',
  (lineHeight, letterSpacing) => {
    const json = `lineHeight={${JSON.stringify(lineHeight)}} letterSpacing={${JSON.stringify(letterSpacing)}}`;
    const css = `lineHeight='${printLineHeight(lineHeight)}' letterSpacing='${printLetterSpacing(letterSpacing)}'`;
    expect(spanMarks(css)).toEqual(spanMarks(json));
  },
);

it.prop([fc.integer({ min: -2000, max: 2000 })])(
  'em is a hundredth of a percent of the font size',
  (n) => {
    const em = n / 1000;
    expect(spanMarks(`letterSpacing='${em}em'`)).toEqual(
      spanMarks(`letterSpacing='${n / 10}%'`),
    );
    if (n >= 0)
      expect(spanMarks(`lineHeight='${em}em'`)).toEqual(
        spanMarks(`lineHeight='${n / 10}%'`),
      );
  },
);

it.prop([
  fc.option(fc.constantFrom('italic', 'oblique')),
  fc.option(
    fc.oneof(
      fc.integer({ min: 1, max: 1000 }).map(String),
      fc.constantFrom('bold', 'normal'),
    ),
  ),
  fc.boolean(),
  decimal(1, 200),
  fc.option(lineHeightArb.filter((v) => v.unit !== 'auto')),
  fc.constantFrom('/', ' / ', '/ ', ' /'),
  // Families a shorthand must not misread: digits, keywords, a slash.
  fc.constantFrom(
    'Inter',
    'Work Sans',
    'Source Serif 4',
    '1942 Report',
    'Bold Sans',
    'Italic 600',
    'AC/DC Sans',
  ),
])(
  'font lowers to the same marks as its longhands, style and weight in either order',
  (style, weight, weightFirst, size, lineHeight, slash, family) => {
    const head = weightFirst ? [weight, style] : [style, weight];
    const font = [
      ...head,
      `${size}px${lineHeight ? `${slash}${printLineHeight(lineHeight)}` : ''}`,
      family,
    ]
      .filter((part) => part !== null)
      .join(' ');
    const weightValue =
      weight === 'bold' ? 700 : weight === 'normal' ? null : weight;
    const longhands = [
      style ? `style='italic'` : '',
      weightValue === null ? '' : `weight={${weightValue}}`,
      `size={${size}}`,
      lineHeight ? `lineHeight={${JSON.stringify(lineHeight)}}` : '',
      `family='${family}'`,
    ].join(' ');
    expect(spanMarks(`font='${font}'`)).toEqual(spanMarks(longhands));
  },
);

// P5: arbitrary CSS-like values never throw; each ends in a value or a diagnostic.
const cssLike = fc.oneof(
  fc.string({ maxLength: 24 }),
  fc
    .array(
      fc.constantFrom(
        '600',
        '16px',
        '/',
        '140%',
        '1.4',
        'em',
        'Inter',
        'italic',
        ' ',
        '{a.b}',
        'normal',
        '-',
        '.',
        'e9',
        'e307',
        '"',
        'bold',
      ),
      { maxLength: 8 },
    )
    .map((parts) => parts.join('')),
);
it.prop([
  fc.constantFrom(
    'font',
    'lineHeight',
    'letterSpacing',
    'size',
    'weight',
    'case',
    'decoration',
    'fill',
  ),
  cssLike,
  fc.boolean(),
])('typography values never throw', (attr, value, onText) => {
  const quoted = value.includes("'") ? JSON.stringify(value) : `'${value}'`;
  const text = onText
    ? `<Text id="t" x={0} y={0} w={1} h={1} ${attr}=${quoted}>a<br>b</Text>`
    : `<Text id="t" x={0} y={0} w={1} h={1}><span ${attr}=${quoted}>a</span></Text>`;
  for (const mode of ['strict', 'lenient'] as const) {
    const result = parse(text, { mode, dialect: 'agent', fragment });
    for (const d of result.diagnostics) expect(typeof d.message).toBe('string');
  }
});

it.prop([cssLike, fc.constantFrom('typography', 'effect', 'color')])(
  'composite Token CSS never throws',
  (value, type) => {
    for (const body of [
      `${type} a.b { c { font: ${value}; } }`,
      `${type} a.b { c: ${value}; }`,
      `${type} a.b { c { ${value} }`,
    ])
      parseTokenBody(body, 'agent');
  },
);

// Composite Tokens: the agent view's CSS reads back to the same Token.
const sourceArb = fc.constantFrom(
  '16',
  '24px',
  '140%',
  '{a.b}',
  '{x.size} * 2',
  'Work Sans',
  '600',
  '-0.02em',
  'a;b',
  '0',
  '1.4',
  'normal',
);
const typographyTokenArb: fc.Arbitrary<CrystalToken> = fc
  .tuple(
    fc.stringMatching(/^[a-z]{1,4}$/),
    fc.dictionary(
      fc.constantFrom(
        'fontFamily',
        'fontSize',
        'fontWeight',
        'lineHeight',
        'letterSpacing',
        'textCase',
        'paragraphSpacing',
        // No CSS property states it: the Token keeps its JSON form.
        'fontStyle',
      ),
      sourceArb,
    ),
    fc.option(fc.constantFrom('Body copy', 'a } b')),
  )
  .map(
    ([name, parts, description]) =>
      ({
        path: `t.${name}`,
        type: 'typography',
        value: { type: 'typography', parts },
        ...(description === null ? {} : { description }),
      }) as CrystalToken,
  );
const effectTokenArb: fc.Arbitrary<CrystalToken> = fc
  .tuple(
    fc.stringMatching(/^[a-z]{1,4}$/),
    fc.constantFrom('dropShadow', 'innerShadow', 'layerBlur'),
    fc.constantFrom('#000000', '{c.ink}', 'rgb(0 0 0 / 50%)', '#05e3c373'),
    fc.tuple(sourceArb, sourceArb, sourceArb, sourceArb),
  )
  .map(
    ([name, type, color, [x, y, radius, spread]]) =>
      ({
        path: `e.${name}`,
        type: 'effect',
        value: { type: 'effect', parts: { type, color, x, y, radius, spread } },
      }) as CrystalToken,
  );

it.prop([
  fc.uniqueArray(fc.oneof(typographyTokenArb, effectTokenArb), {
    maxLength: 4,
    selector: (t) => t.path,
  }),
])('composite Tokens read back from the agent view unchanged', (tokens) => {
  const sorted = [...tokens].sort((a, b) => (a.path < b.path ? -1 : 1));
  const doc: CrystalDocument = {
    ...emptyDocument(),
    tokenSets: [{ id: 's', name: 'S', status: 'enabled', tokens: sorted }],
  };
  const view = print(doc, { agentSyntax: 'css' });
  const back = parse(view, { mode: 'strict', dialect: 'agent' });
  expect(back.diagnostics).toEqual([]);
  expect(back.doc.tokenSets).toEqual(doc.tokenSets);
  const file = parse(print(doc), { mode: 'strict', dialect: 'agent' });
  expect(file.doc.tokenSets).toEqual(doc.tokenSets);
});
