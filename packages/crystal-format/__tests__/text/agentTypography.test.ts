import { describe, expect, it } from 'vitest';
import { documentEquals } from '../../src/model/document';
import type { CrystalDocument } from '../../src/model/types';
import { parse } from '../../src/text/parse';
import { print } from '../../src/text/print';

const fragment = { pageId: 'p', parentId: null };
const box = 'x={0} y={0} w={10} h={10}';

function read(text: string, mode: 'strict' | 'lenient' = 'strict') {
  return parse(text, { mode, dialect: 'agent', fragment });
}

function runs(doc: CrystalDocument, id: string) {
  const out: { text: string; marks: Record<string, unknown> }[] = [];
  const visit = (node: {
    type: string;
    text?: string;
    content?: unknown[];
    marks?: { type: string; attrs: { value: unknown } }[];
  }): void => {
    if (node.type === 'text')
      out.push({
        text: node.text!,
        marks: Object.fromEntries(
          (node.marks ?? []).map((mark) => [mark.type, mark.attrs.value]),
        ),
      });
    for (const child of node.content ?? []) visit(child as never);
  };
  visit(doc.nodes.get(id)!.text as never);
  return out;
}

function onPage(doc: CrystalDocument): CrystalDocument {
  return { ...doc, pages: [{ id: 'p', name: 'P' }] };
}

describe('agent dialect: typography values', () => {
  it('reads units as the inspector stores them', () => {
    const result = read(
      `<Text id="t" ${box}><span size='18px' lineHeight='140%' letterSpacing='-3.5%'>a</span><span lineHeight='64px' letterSpacing='1px'>b</span><span lineHeight='1.5em' letterSpacing='-0.02em'>c</span><span lineHeight='auto' letterSpacing='2'>d</span></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(runs(result.doc, 't').map((run) => run.marks)).toEqual([
      {
        fontSize: 18,
        lineHeight: { unit: 'percent', value: 140 },
        letterSpacing: { unit: 'percent', value: -3.5 },
      },
      {
        lineHeight: { unit: 'px', value: 64 },
        letterSpacing: { unit: 'px', value: 1 },
      },
      {
        lineHeight: { unit: 'percent', value: 150 },
        letterSpacing: { unit: 'percent', value: -2 },
      },
      {
        lineHeight: { unit: 'auto' },
        letterSpacing: { unit: 'px', value: 2 },
      },
    ]);
  });

  it('refuses a unitless line height, saying what it accepts', () => {
    const result = read(
      `<Text id="t" ${box}><span lineHeight='1.4'>a</span></Text>`,
      'lenient',
    );
    expect(result.diagnostics).toMatchObject([
      {
        nodeId: 't',
        expected: '"<n>%", "<n>px", "<n>em" or "auto"',
        got: '1.4',
      },
    ]);
  });

  it('reads the font shorthand and CSS keywords on a span', () => {
    const result = read(
      `<Text id="t" ${box}><span font='italic 600 18px/1.4em Work Sans' case='uppercase' decoration='line-through'>a</span><span font='16px "Inter Display"'>b</span></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(runs(result.doc, 't').map((run) => run.marks)).toEqual([
      {
        fontSize: 18,
        fontFamily: 'Work Sans',
        fontWeight: 600,
        fontStyle: 'italic',
        lineHeight: { unit: 'percent', value: 140 },
        textDecoration: 'strike',
        textCase: 'upper',
      },
      { fontSize: 16, fontFamily: 'Inter Display' },
    ]);
  });

  it.each([
    ['bold 16px Inter', { fontWeight: 700, fontSize: 16, fontFamily: 'Inter' }],
    [
      '600 italic 18px Inter',
      {
        fontWeight: 600,
        fontStyle: 'italic',
        fontSize: 18,
        fontFamily: 'Inter',
      },
    ],
    [
      'normal italic 18px Inter',
      { fontStyle: 'italic', fontSize: 18, fontFamily: 'Inter' },
    ],
    ['16px 1942 Report', { fontSize: 16, fontFamily: '1942 Report' }],
    ['16px Bold Sans', { fontSize: 16, fontFamily: 'Bold Sans' }],
    [
      '16px / 150% AC/DC Sans',
      {
        fontSize: 16,
        lineHeight: { unit: 'percent', value: 150 },
        fontFamily: 'AC/DC Sans',
      },
    ],
  ])('reads font="%s" with its parts in any CSS order', (font, marks) => {
    const result = read(
      `<Text id="t" ${box}><span font='${font}'>a</span></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(runs(result.doc, 't')[0]!.marks).toEqual(marks);
  });

  it('refuses a value too large to store instead of throwing', () => {
    const result = read(
      `<Text id="t" ${box}><span lineHeight='1e307em' letterSpacing='1e307em'>a</span></Text>`,
      'lenient',
    );
    expect(result.diagnostics.map((d) => d.got)).toEqual([
      '1e307em',
      '1e307em',
    ]);
  });

  it('refuses a long run of digits that is not a number without stalling', () => {
    // Each pattern reads a run of digits one way only: an ambiguous split took
    // over a second to refuse 30,000 zeros and grows with the square.
    const digits = `${'0'.repeat(100_000)}x`;
    const result = read(
      `<Text id="t" ${box}><span weight='${digits}' lineHeight='${digits}'>a</span></Text>`,
      'lenient',
    );
    expect(result.diagnostics.map((d) => d.got)).toEqual([digits, digits]);
  });

  it('refuses a font that conflicts with an attribute beside it', () => {
    const result = read(
      `<Text id="t" ${box}><span font='16px Inter' size={18}>a</span></Text>`,
      'lenient',
    );
    expect(result.diagnostics).toMatchObject([
      { message: 'text content: span: font: conflicts with size' },
    ]);
  });

  it('reads fill="none" on a span as an empty range fill, which v1 refuses', () => {
    const text = `<Text id="t" ${box}>a<span fill='none'>b</span></Text>`;
    const result = read(text);
    expect(result.diagnostics).toEqual([]);
    expect(runs(result.doc, 't')[1]!.marks).toEqual({ fills: [] });
    expect(
      parse(text.replace("fill='none'", 'fill="none"'), {
        mode: 'strict',
        fragment,
      }).diagnostics,
    ).toHaveLength(1);
  });

  it('reads <br> and <br/> as line breaks, which v1 refuses', () => {
    const text = `<Text id="t" ${box}>Line one<br>
      Line <b>two</b><br/>three</Text>`;
    const result = read(text);
    expect(result.diagnostics).toEqual([]);
    expect(runs(result.doc, 't').map((run) => run.text)).toEqual([
      'Line one\nLine ',
      'two',
      '\nthree',
    ]);
    expect(
      parse(text, { mode: 'strict', fragment }).diagnostics[0]?.message,
    ).toContain('unknown tag <br>');
  });
});

describe('agent dialect: typography on a Text', () => {
  it('gives literal typography on a Text to every run without its own', () => {
    const result = read(
      `<Text id="t" ${box} font='600 40px/120% Inter' letterSpacing='-3.5%'>Hi <b>there</b> <span size={12}>small</span></Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    const common = {
      fontFamily: 'Inter',
      lineHeight: { unit: 'percent', value: 120 },
      letterSpacing: { unit: 'percent', value: -3.5 },
    };
    expect(runs(result.doc, 't')).toEqual([
      { text: 'Hi ', marks: { ...common, fontSize: 40, fontWeight: 600 } },
      { text: 'there', marks: { ...common, fontSize: 40, fontWeight: 700 } },
      { text: ' ', marks: { ...common, fontSize: 40, fontWeight: 600 } },
      { text: 'small', marks: { ...common, fontSize: 12, fontWeight: 600 } },
    ]);
    expect(result.doc.nodes.get('t')?.attrs).not.toHaveProperty('size');
  });

  it('gives italic in a Text font to its runs', () => {
    const result = read(
      `<Text id="t" ${box} font='italic 16px Inter'>a</Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(runs(result.doc, 't')[0]!.marks).toEqual({
      fontSize: 16,
      fontFamily: 'Inter',
      fontStyle: 'italic',
    });
  });

  it.each([
    [`<Text id="t" ${box} font='16px Inter' />`],
    [`<Text id="t" ${box} size='18px'></Text>`],
  ])('refuses literals on a Text with no run to carry them: %s', (text) => {
    expect(read(text, 'lenient').diagnostics).toMatchObject([
      { code: 'invalid-attr', nodeId: 't', expected: '<Text …>text</Text>' },
    ]);
  });

  it('says which Text attribute holds a refused value', () => {
    expect(
      read(`<Text id="t" ${box} lineHeight='1.4'>a</Text>`, 'lenient')
        .diagnostics,
    ).toMatchObject([
      { code: 'invalid-attr', nodeId: 't', attr: 'lineHeight', got: '1.4' },
    ]);
  });

  // One rule on every Text: a plain value goes on every run, whatever else is bound; beside a
  // Text style it takes over that one property (`typographyOverrides.test.ts`).
  it.each([
    [`size={40} family="{type.family}"`, 'text:fontFamily'],
    [
      `size={40} bind={{"text:fontWeight":{"source":"{w}"}}}`,
      'text:fontWeight',
    ],
  ])(
    'puts a literal beside a reference to another field on every run: %s',
    (attrs, key) => {
      const result = read(`<Text id="t" ${box} ${attrs}>a</Text>`, 'lenient');
      expect(result.diagnostics).toEqual([]);
      expect(runs(result.doc, 't')[0]!.marks).toMatchObject({ fontSize: 40 });
      expect(result.doc.nodes.get('t')!.attrs.bind).toHaveProperty([key]);
      expect(result.detached).toMatchObject([
        { attr: 'size', field: 'fontSize', value: 40, source: null },
      ]);
    },
  );

  it('reads literal case and decoration on a Text onto every run', () => {
    const result = read(
      `<Text id="t" ${box} case='upper' decoration='underline'>a</Text>`,
      'lenient',
    );
    expect(result.diagnostics).toEqual([]);
    expect(runs(result.doc, 't')[0]!.marks).toEqual({
      textCase: 'upper',
      textDecoration: 'underline',
    });
  });

  it('reads token references in a Text font as whole-Text bindings', () => {
    const result = read(
      `<Text id="t" ${box} font='{type.weight} {type.size}/{type.leading} {type.family}'>a</Text>`,
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.doc.nodes.get('t')?.attrs.bind).toEqual({
      'text:fontWeight': { source: '{type.weight}' },
      'text:fontSize': { source: '{type.size}' },
      'text:lineHeight': { source: '{type.leading}' },
      'text:fontFamily': { source: '{type.family}' },
    });
  });
});

describe('agent dialect: printing typography', () => {
  it('lifts typography every run shares onto the Text, exactly', () => {
    const written = read(
      `<Text id="t" ${box}><span font='600 40px/120% Inter' letterSpacing='-3.5%'>Hi </span><span font='600 40px/120% Inter' letterSpacing='-3.5%' fill='none'>there</span></Text>`,
    );
    const doc = onPage(written.doc);
    const view = print(doc, { agentSyntax: 'css' });
    expect(view).toContain(
      `<Text id='t' x={0} y={0} w={10} h={10} font='600 40px/120% Inter' letterSpacing='-3.5%'>Hi <span fill='none'>there</span></Text>`,
    );
    const back = parse(view, { mode: 'strict', dialect: 'agent' });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
    // The file is v1: JSON values, nothing lifted.
    expect(print(doc)).toContain(
      `<span size={40} family="Inter" weight={600} lineHeight={{"unit":"percent","value":120}} letterSpacing={{"unit":"percent","value":-3.5}}>Hi </span>`,
    );
  });

  it('does not lift onto a Text whose typography is token-bound', () => {
    const written = read(
      `<Text id="t" ${box} weight="{type.weight}"><span size={40}>a</span></Text>`,
    );
    expect(written.diagnostics).toEqual([]);
    const view = print(onPage(written.doc), {
      agentSyntax: 'css',
      inlineReferences: true,
    });
    expect(view).toContain(`weight='{type.weight}'><span size={40}>a</span>`);
  });
});

describe('agent dialect: composite Tokens', () => {
  const tokens = `<Crystal version="1"><Tokens id="s" name="S">
    typography cl.type {
      display { font: {cl.weight.semibold} {cl.size.display}/{cl.leading.tight} {cl.font.sans}; letter-spacing: {cl.tracking.display}; text-transform: uppercase }
      body { font: 400 16/150% Work Sans; letter-spacing: 0; }
    }
    effect cl.shadow { window: 0 24px 64px #050E3C73; inner: inset 0 1 2 1 {cl.color.ink}; }
  </Tokens></Crystal>`;

  it('reads a typography rule and a box-shadow as the Tokens parts', () => {
    const result = parse(tokens, { mode: 'strict', dialect: 'agent' });
    expect(result.diagnostics).toEqual([]);
    expect(
      result.doc.tokenSets[0]!.tokens.map((t) => [t.path, t.value]),
    ).toEqual([
      [
        'cl.shadow.inner',
        {
          type: 'effect',
          parts: {
            type: 'innerShadow',
            color: '{cl.color.ink}',
            x: '0',
            y: '1',
            radius: '2',
            spread: '1',
          },
        },
      ],
      [
        'cl.shadow.window',
        {
          type: 'effect',
          parts: {
            type: 'dropShadow',
            color: '#050E3C73',
            x: '0',
            y: '24px',
            radius: '64px',
            spread: '0',
          },
        },
      ],
      [
        'cl.type.body',
        {
          type: 'typography',
          parts: {
            fontFamily: 'Work Sans',
            fontSize: '16',
            fontWeight: '400',
            lineHeight: '150%',
            letterSpacing: '0',
          },
        },
      ],
      [
        'cl.type.display',
        {
          type: 'typography',
          parts: {
            fontWeight: '{cl.weight.semibold}',
            fontSize: '{cl.size.display}',
            lineHeight: '{cl.leading.tight}',
            fontFamily: '{cl.font.sans}',
            letterSpacing: '{cl.tracking.display}',
            textCase: 'upper',
          },
        },
      ],
    ]);
  });

  it('prints them in CSS in the agent view and as JSON in the file', () => {
    const doc = parse(tokens, { mode: 'strict', dialect: 'agent' }).doc;
    const view = print(doc, { agentSyntax: 'css' });
    expect(view).toContain('      window: 0 24px 64px #050E3C73;\n');
    expect(view).toContain(
      '      display { font: {cl.weight.semibold} {cl.size.display}/{cl.leading.tight} {cl.font.sans}; letter-spacing: {cl.tracking.display}; text-transform: upper; }\n',
    );
    const back = parse(view, { mode: 'strict', dialect: 'agent' });
    expect(back.diagnostics).toEqual([]);
    expect(documentEquals(back.doc, doc)).toBe(true);
    const file = print(doc);
    expect(file).toContain('display: {"parts":');
    expect(file).toContain('window: {"parts":');
  });

  it('refuses a unitless line height in a Token font, and prints one as line-height', () => {
    const refused = parse(
      `<Crystal version="1"><Tokens id="s" name="S">typography t { a { font: 16px/1.4 Inter; letter-spacing: 0; } }</Tokens></Crystal>`,
      { mode: 'lenient', dialect: 'agent' },
    );
    expect(refused.diagnostics[0]?.message).toContain('needs a unit');
    const doc = {
      ...refused.doc,
      tokenSets: [
        {
          id: 's',
          name: 'S',
          status: 'enabled',
          tokens: [
            {
              path: 't.a',
              type: 'typography',
              value: {
                type: 'typography',
                parts: {
                  fontFamily: 'Inter',
                  fontSize: '16',
                  fontWeight: '400',
                  lineHeight: '24',
                  letterSpacing: '0',
                },
              },
            },
          ],
        },
      ],
    } as CrystalDocument;
    const view = print(doc, { agentSyntax: 'css' });
    expect(view).toContain(
      'a { font: 400 16 Inter; line-height: 24; letter-spacing: 0; }',
    );
    const back = parse(view, { mode: 'strict', dialect: 'agent' });
    expect(back.diagnostics).toEqual([]);
    expect(back.doc.tokenSets).toEqual(doc.tokenSets);
  });

  it('refuses a nested rule in v1 and outside a typography block', () => {
    const v1 = parse(tokens, { mode: 'lenient' });
    expect(v1.diagnostics.length).toBeGreaterThan(0);
    const color = parse(
      `<Crystal version="1"><Tokens id="s" name="S">color c { a { font: 16px Inter; } }</Tokens></Crystal>`,
      { mode: 'lenient', dialect: 'agent' },
    );
    expect(color.diagnostics[0]?.message).toContain(
      'a nested rule is a typography Token',
    );
  });
});

describe('agent dialect: typography of an existing Text, stated alone', () => {
  const rich = read(
    `<Text id="t" ${box}><b>Hello</b> <span family='Lato'>world</span></Text>`,
  ).doc.nodes.get('t')!.text;
  const restyle = (tag: string, attributeText = rich) =>
    parse(tag, {
      mode: 'lenient',
      dialect: 'agent',
      fragment: { ...fragment, attributeText },
    });

  it('goes to every run the Text has and keeps their other marks', () => {
    const result = restyle(`<Text id="t" ${box} family='Roboto' size={20} />`);
    expect(result.diagnostics).toEqual([]);
    const doc = result.doc.nodes.get('t')!;
    const nodes = new Map([['t', { ...doc, text: result.attributeText! }]]);
    const styled = runs({ ...result.doc, nodes }, 't');
    expect(styled.map((run) => run.text).join('')).toBe('Hello world');
    for (const run of styled)
      expect(run.marks).toMatchObject({ fontFamily: 'Roboto', fontSize: 20 });
    expect(styled[0]!.marks).toHaveProperty('fontWeight');
  });

  it('is refused where there is no run to carry it', () => {
    const empty = read(`<Text id="t" ${box} />`).doc.nodes.get('t')!.text;
    for (const text of [empty, null]) {
      const result = restyle(`<Text id="t" ${box} family='Roboto' />`, text);
      expect(result.attributeText).toBeUndefined();
      expect(result.diagnostics.length).toBeGreaterThan(0);
    }
  });
});
