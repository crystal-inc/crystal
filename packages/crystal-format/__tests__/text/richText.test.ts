import { describe, expect, it } from 'vitest';
import { fc, it as propertyIt } from '@fast-check/vitest';
import { hexToRgba, solidFill } from '@repo/paint';
import {
  canonicalizeTextDoc,
  canonicalizeNodeText,
  parseRichText,
  printRichText,
} from '../../src/text/richText';
import {
  precisionPolicy,
  type ProjectionPrecision,
} from '../../src/model/precision';

const run = (
  text: string,
  marks: { type: string; attrs: Record<string, unknown> }[] = [],
) => ({
  type: 'text',
  text,
  ...(marks.length ? { marks } : {}),
});
const mark = (
  type: string,
  value: unknown,
  tokenRef: string | null = null,
) => ({ type, attrs: { value, tokenRef } });
const para = (content: unknown[], attrs: Record<string, unknown> = {}) => ({
  type: 'paragraph',
  attrs: {
    textAlign: 'left',
    paragraphSpacing: 0,
    paragraphIndent: 0,
    ...attrs,
  },
  ...(content.length ? { content } : {}),
});

describe('rich text markup', () => {
  it('prints a single default paragraph inline with b/i/u/s wrappers', () => {
    const doc = canonicalizeTextDoc({
      type: 'doc',
      content: [
        para([
          run('Write '),
          run('together', [mark('fontWeight', 700)]),
          run('!', [
            mark('fontStyle', 'italic'),
            mark('textDecoration', 'underline-strike'),
          ]),
        ]),
      ],
    });
    expect(printRichText(doc)).toBe(
      'Write <b>together</b><i><u><s>!</s></u></i>',
    );
  });

  it('prints multiple paragraphs, lists and spans with token refs', () => {
    const doc = canonicalizeTextDoc({
      type: 'doc',
      content: [
        para([run('Title', [mark('fontSize', 56, '{type.h1.size}')])], {
          textAlign: 'center',
        }),
        {
          type: 'bullet_list',
          attrs: { bulletStyle: 'dash' },
          content: [
            {
              type: 'list_item',
              attrs: { listStyle: null, listSpacing: 0 },
              content: [para([run('one')])],
            },
          ],
        },
      ],
    });
    expect(printRichText(doc)).toBe(
      '<p align="center"><span size={56} sizeRef="{type.h1.size}">Title</span></p><ul style="dash"><li>one</li></ul>',
    );
  });

  it('parses markup back to the same canonical document', () => {
    const doc = canonicalizeTextDoc({
      type: 'doc',
      content: [
        para([
          run('a < b & c'),
          run('bold', [mark('fontWeight', 700)]),
          run(' end'),
        ]),
        para(
          [
            run('two', [
              mark('fills', [solidFill(hexToRgba('#ff0000'))]),
              mark('fontSize', 12),
            ]),
          ],
          {
            textAlign: 'right',
            paragraphSpacing: 8,
          },
        ),
        {
          type: 'ordered_list',
          attrs: { order: 3 },
          content: [
            {
              type: 'list_item',
              attrs: { listStyle: 'decimal', listSpacing: 2 },
              content: [para([run('x')])],
            },
          ],
        },
      ],
    });
    const printed = printRichText(doc);
    const parsed = parseRichText(printed, false);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(doc);
  });

  it('preserves plain leading and trailing spaces in a single run on round trip', () => {
    const doc = canonicalizeTextDoc({
      type: 'doc',
      content: [para([run(' Hello ')])],
    });
    const printed = printRichText(doc);
    const parsed = parseRichText(printed, false);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(doc);
  });

  it('preserves plain leading and trailing spaces in an inline-marked run on round trip', () => {
    const doc = canonicalizeTextDoc({
      type: 'doc',
      content: [
        para([run('a'), run(' pad ', [mark('fontWeight', 700)]), run('b')]),
      ],
    });
    const printed = printRichText(doc);
    const parsed = parseRichText(printed, false);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(doc);
  });

  it('treats content without block tags as one paragraph and collapses indentation whitespace', () => {
    const parsed = parseRichText('\n    Write <b>together</b>\n  ', true);
    expect(parsed.doc).toEqual(
      canonicalizeTextDoc({
        type: 'doc',
        content: [
          para([run('Write '), run('together', [mark('fontWeight', 700)])]),
        ],
      }),
    );
  });

  it('merges adjacent runs with identical marks and sorts marks canonically', () => {
    const doc = canonicalizeTextDoc({
      type: 'doc',
      content: [
        para([
          run('a', [mark('fontStyle', 'italic'), mark('fontWeight', 700)]),
          run('b', [mark('fontWeight', 700), mark('fontStyle', 'italic')]),
        ]),
      ],
    });
    expect(doc).toEqual(
      canonicalizeTextDoc({
        type: 'doc',
        content: [
          para([
            run('ab', [mark('fontWeight', 700), mark('fontStyle', 'italic')]),
          ]),
        ],
      }),
    );
  });

  it('closes nested spans at the nearest matching tag and restores outer styles', () => {
    const parsed = parseRichText(
      '<span size={96} family="Anton">LUDZIE OD <span fill="#ff5500">ŻELAZA</span> RAZEM</span>',
      false,
    );
    expect(parsed.errors).toEqual([]);
    expect(printRichText(parsed.doc)).toBe(
      '<span size={96} family="Anton">LUDZIE OD </span><span size={96} family="Anton" fill="#ff5500">ŻELAZA</span><span size={96} family="Anton"> RAZEM</span>',
    );
  });

  it('preserves a nested span token fill without extending its range to the outer span', () => {
    const parsed = parseRichText(
      '<span size={96} family="Anton">LUDZIE OD <span fill="{kz.color.hot}">ŻELAZA</span> RAZEM</span>',
      false,
    );
    expect(parsed.errors).toEqual([]);
    expect(
      parsed.doc.content![0]!.content!.map(
        (node: { text?: string }) => node.text,
      ),
    ).toEqual(['LUDZIE OD ', 'ŻELAZA', ' RAZEM']);
    expect(Object.values(parsed.bindings ?? {})).toEqual([
      { source: '{kz.color.hot}' },
    ]);
    expect(parsed.doc.content![0]!.content![0]!.marks).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'fills' })]),
    );
    expect(parsed.doc.content![0]!.content![2]!.marks).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'fills' })]),
    );
  });

  it.each([
    ['<span>A<span>B</span>', 'unclosed <span>'],
    ['<span>A<span>B</span></span></span>', 'unexpected </span>'],
    ['<span>A<span>B</span></b></span>', 'unexpected </b>'],
  ])('rejects malformed closing tags in %s', (source, diagnostic) => {
    const parsed = parseRichText(source, false);
    expect(parsed.errors).toContain(diagnostic);
    expect(printRichText(parsed.doc)).toBe('');
  });

  it.each(['span', 'b', 'i', 'u', 's'])(
    'closes every level of repeated nested <%s> without leaking marks to siblings',
    (tag) => {
      for (const depth of [1, 2, 3, 8, 32]) {
        const parsed = parseRichText(
          `<${tag}>`.repeat(depth) + 'A' + `</${tag}>`.repeat(depth) + 'B',
          false,
        );
        expect(parsed.errors).toEqual([]);
        expect(printRichText(parsed.doc)).toBe(
          tag === 'span' ? 'AB' : `<${tag}>A</${tag}>B`,
        );
        expect(parseRichText(printRichText(parsed.doc), false).doc).toEqual(
          parsed.doc,
        );
      }
    },
  );

  it('inherits and overrides literal styles through three nested spans and restores each parent', () => {
    const parsed = parseRichText(
      '<span size={20} family="Outer" fill="#ff0000">A<span size={30} fill="#00ff00">B<span family="Inner" fill={[]}>C</span>D</span>E</span>Z',
      false,
    );
    const red = mark('fills', [solidFill(hexToRgba('#ff0000'))]);
    const green = mark('fills', [solidFill(hexToRgba('#00ff00'))]);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(
      canonicalizeTextDoc({
        type: 'doc',
        content: [
          para([
            run('A', [mark('fontSize', 20), mark('fontFamily', 'Outer'), red]),
            run('B', [
              mark('fontSize', 30),
              mark('fontFamily', 'Outer'),
              green,
            ]),
            run('C', [
              mark('fontSize', 30),
              mark('fontFamily', 'Inner'),
              mark('fills', []),
            ]),
            run('D', [
              mark('fontSize', 30),
              mark('fontFamily', 'Outer'),
              green,
            ]),
            run('E', [mark('fontSize', 20), mark('fontFamily', 'Outer'), red]),
            run('Z'),
          ]),
        ],
      }),
    );
    const roundTrip = parseRichText(printRichText(parsed.doc), false);
    expect(roundTrip.errors).toEqual([]);
    expect(roundTrip.doc).toEqual(parsed.doc);
  });

  it('keeps inherited token fill references independent for each restored outer run', () => {
    const parsed = parseRichText(
      '<span fill="{kz.outer}">A<span fill="{kz.inner}">B</span>C</span>',
      false,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.bindings).toEqual({
      'fill-range:{"fillKey":"run-1","field":"paint","range":{"from":1,"to":2}}':
        { source: '{kz.outer}' },
      'fill-range:{"fillKey":"run-2","field":"paint","range":{"from":2,"to":3}}':
        { source: '{kz.inner}' },
      'fill-range:{"fillKey":"run-3","field":"paint","range":{"from":3,"to":4}}':
        { source: '{kz.outer}' },
    });
    expect(parsed.doc.content![0]!.content).toMatchObject([
      {
        text: 'A',
        marks: [
          { type: 'fills', attrs: { value: [{ referenceId: 'run-1' }] } },
        ],
      },
      {
        text: 'B',
        marks: [
          { type: 'fills', attrs: { value: [{ referenceId: 'run-2' }] } },
        ],
      },
      {
        text: 'C',
        marks: [
          { type: 'fills', attrs: { value: [{ referenceId: 'run-3' }] } },
        ],
      },
    ]);
    expect(parseRichText(printRichText(parsed.doc), false).doc).toEqual(
      parsed.doc,
    );
  });

  it('keeps UTF-16 token fill ranges aligned across emoji, entities and Polish text', () => {
    const parsed = parseRichText(
      '<span fill="{kz.outer}">A😀<span fill="{kz.inner}">&amp;Ż</span>C</span>',
      false,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.bindings).toEqual({
      'fill-range:{"fillKey":"run-1","field":"paint","range":{"from":1,"to":4}}':
        { source: '{kz.outer}' },
      'fill-range:{"fillKey":"run-4","field":"paint","range":{"from":4,"to":6}}':
        { source: '{kz.inner}' },
      'fill-range:{"fillKey":"run-6","field":"paint","range":{"from":6,"to":7}}':
        { source: '{kz.outer}' },
    });
    expect(parsed.doc.content![0]!.content).toMatchObject([
      {
        text: 'A😀',
        marks: [
          { type: 'fills', attrs: { value: [{ referenceId: 'run-1' }] } },
        ],
      },
      {
        text: '&Ż',
        marks: [
          { type: 'fills', attrs: { value: [{ referenceId: 'run-4' }] } },
        ],
      },
      {
        text: 'C',
        marks: [
          { type: 'fills', attrs: { value: [{ referenceId: 'run-6' }] } },
        ],
      },
    ]);
    const roundTrip = parseRichText(printRichText(parsed.doc), false);
    expect(roundTrip.errors).toEqual([]);
    expect(roundTrip.doc).toEqual(parsed.doc);
  });

  it('inherits whole-Text size and family tokens through nested fill overrides', () => {
    const parsed = parseRichText(
      '<span size="{kz.size}" family="{kz.family}">A<span fill="{kz.hot}">B</span>C</span>',
      false,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.bindings).toEqual({
      'fill-range:{"fillKey":"run-2","field":"paint","range":{"from":2,"to":3}}':
        { source: '{kz.hot}' },
      'text:fontSize': { source: '{kz.size}' },
      'text:fontFamily': { source: '{kz.family}' },
    });
    for (const node of parsed.doc.content![0]!.content!) {
      expect(node.marks).toEqual(
        expect.arrayContaining([
          mark('fontSize', 16, 'kz.size'),
          mark('fontFamily', 'Inter', 'kz.family'),
        ]),
      );
    }
    expect(parseRichText(printRichText(parsed.doc), false).doc).toEqual(
      parsed.doc,
    );
  });

  it.each([
    '<span size="{kz.size}">A<span size={20}>B</span>C</span>',
    '<span family="{kz.family}">A<span family="Anton">B</span>C</span>',
    '<span size="{kz.size}">A<span size="{kz.other}">B</span>C</span>',
  ])('rejects partial scalar typography token scopes in %s', (source) => {
    expect(parseRichText(source, false).errors).toEqual([
      expect.stringContaining(
        'inline token references must cover the whole Text',
      ),
    ]);
  });

  it.each([
    '<span></span>',
    '<span><span></span></span>',
    '<span size={20}><span fill="#ff0000"/></span>',
  ])('discards empty spans without producing text in %s', (source) => {
    const parsed = parseRichText(source + 'plain', false);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(
      canonicalizeTextDoc({ type: 'doc', content: [para([run('plain')])] }),
    );
  });

  it('preserves entities and plain spaces while collapsing newlines inside nested spans', () => {
    const parsed = parseRichText(
      '<span size={20}> A&amp;&lt;&gt; <span>B</span>\nC </span>',
      false,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(
      canonicalizeTextDoc({
        type: 'doc',
        content: [para([run(' A&<> B C ', [mark('fontSize', 20)])])],
      }),
    );
    expect(parseRichText(printRichText(parsed.doc), false).doc).toEqual(
      parsed.doc,
    );
  });

  it.each(['<br>', '<br/>'])(
    'rejects HTML line breaks %s inside nested spans',
    (lineBreak) => {
      const parsed = parseRichText(
        `<span>A<span>B${lineBreak}C</span>D</span>`,
        false,
      );
      expect(parsed.errors).toContain('unknown tag <br> in text');
      expect(printRichText(parsed.doc)).toBe('');
    },
  );

  it('keeps separate paragraphs as line breaks in nested span content', () => {
    const parsed = parseRichText(
      '<p><span>A<span>B</span></span></p><p><span>C</span></p>',
      false,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(
      canonicalizeTextDoc({
        type: 'doc',
        content: [para([run('AB')]), para([run('C')])],
      }),
    );
    expect(parseRichText(printRichText(parsed.doc), false).doc).toEqual(
      parsed.doc,
    );
  });

  it('combines mixed b/i/u tags with nested span overrides and restores outer marks', () => {
    const parsed = parseRichText(
      '<b><span size={20}>A<i><span weight={400}><u>B</u></span></i>C</span></b>D',
      false,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(
      canonicalizeTextDoc({
        type: 'doc',
        content: [
          para([
            run('A', [mark('fontSize', 20), mark('fontWeight', 700)]),
            run('B', [
              mark('fontSize', 20),
              mark('fontWeight', 400),
              mark('fontStyle', 'italic'),
              mark('textDecoration', 'underline'),
            ]),
            run('C', [mark('fontSize', 20), mark('fontWeight', 700)]),
            run('D'),
          ]),
        ],
      }),
    );
    expect(parseRichText(printRichText(parsed.doc), false).doc).toEqual(
      parsed.doc,
    );
  });

  it.each([
    ['<span><b>A</span>', 'unclosed <b>'],
    ['<span><b><i>A</span></b></i>', 'unclosed <i>'],
    ['<span>A</root></span>', 'unexpected </root>'],
  ])('rejects crossed and unknown closing tags in %s', (source, diagnostic) => {
    const parsed = parseRichText(source, false);
    expect(parsed.errors).toContain(diagnostic);
    expect(printRichText(parsed.doc)).toBe('');
  });

  propertyIt.prop(
    [
      fc.array(
        fc.record({
          size: fc.integer({ min: 1, max: 256 }),
          family: fc.constantFrom('Inter', 'Anton', 'Work Sans'),
          fill: fc.constantFrom('#ff0000', '#00ff00', '#0000ff'),
        }),
        { minLength: 1, maxLength: 20 },
      ),
    ],
    { numRuns: 200 },
  )(
    'nested span styles survive every close and canonical round trip',
    (styles) => {
      const source =
        styles
          .map(
            ({ size, family, fill }) =>
              `<span size={${size}} family="${family}" fill="${fill}">A`,
          )
          .join('') + '</span>B'.repeat(styles.length);
      const expectedRuns = styles.map(({ size, family, fill }) =>
        run('A', [
          mark('fontSize', size),
          mark('fontFamily', family),
          mark('fills', [solidFill(hexToRgba(fill))]),
        ]),
      );
      for (const style of [...styles].reverse().slice(1)) {
        expectedRuns.push(
          run('B', [
            mark('fontSize', style.size),
            mark('fontFamily', style.family),
            mark('fills', [solidFill(hexToRgba(style.fill))]),
          ]),
        );
      }
      expectedRuns.push(run('B'));
      const parsed = parseRichText(source, false);
      expect(parsed.errors).toEqual([]);
      expect(parsed.doc).toEqual(
        canonicalizeTextDoc({ type: 'doc', content: [para(expectedRuns)] }),
      );
      const roundTrip = parseRichText(printRichText(parsed.doc), false);
      expect(roundTrip.errors).toEqual([]);
      expect(roundTrip.doc).toEqual(parsed.doc);
    },
  );

  it('recovers crossed inline tags in lenient mode while reporting the missing close', () => {
    const parsed = parseRichText('<span><b>A</span>B', true);
    expect(parsed.errors).toEqual(['unclosed <b>']);
    expect(printRichText(parsed.doc)).toBe('<b>A</b>B');
  });

  it('never throws on broken markup in lenient mode', () => {
    const parsed = parseRichText('open <b>unclosed <span size={', true);
    expect(parsed.errors.length).toBeGreaterThan(0);
    expect(parsed.doc.type).toBe('doc');
  });
});

it.each(['balance', 'pretty'])(
  'preserves non-default %s paragraph wrapping through Crystal markup',
  (strategy) => {
    const doc = canonicalizeTextDoc({
      type: 'doc',
      content: [
        para([run('Less repetition. More imagination.')], {
          textWrapStrategy: strategy,
        }),
      ],
    });
    const printed = printRichText(doc);
    expect(printed).toContain(`wrap="${strategy}"`);
    const parsed = parseRichText(printed, false);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(doc);
  },
);

it('round-trips span Fill overrides and an explicit empty Fill array', () => {
  const source =
    '<span fill="#ff0000">red</span> inherited <span fill={[]}>clear</span>';
  const parsed = parseRichText(source, false);
  expect(parsed.errors).toEqual([]);
  expect(parsed.doc.content![0]!.content![0]!.marks).toEqual([
    mark('fills', [solidFill(hexToRgba('#ff0000'))]),
  ]);
  expect(parsed.doc.content![0]!.content![1]!.marks).toBeUndefined();
  expect(parsed.doc.content![0]!.content![2]!.marks).toEqual([
    mark('fills', []),
  ]);
  expect(printRichText(parsed.doc)).toBe(source);
});

it('rejects the removed color span attribute and malformed Fill arrays', () => {
  expect(
    parseRichText('<span color="#ff0000">old</span>', false).errors,
  ).not.toEqual([]);
  expect(
    parseRichText('<span fill={[{"paint":{"type":"bogus"}}]}>bad</span>', false)
      .errors,
  ).not.toEqual([]);
});

it('canonicalizes rich-text numeric values before merging runs without mutating the input', () => {
  const paint = solidFill(hexToRgba('#D2F65A'));
  const source = {
    type: 'doc',
    content: [
      {
        type: 'ordered_list',
        attrs: { order: 2 },
        content: [
          {
            type: 'list_item',
            attrs: { listStyle: 'decimal', listSpacing: 8.123456 },
            content: [
              para(
                [
                  run('one', [
                    mark('fills', [paint]),
                    mark('fontSize', 20.123456),
                  ]),
                  run('two', [
                    mark('fills', [paint]),
                    mark('fontSize', 20.123459),
                  ]),
                ],
                { paragraphSpacing: 12.123456, paragraphIndent: 2.123456 },
              ),
            ],
          },
        ],
      },
    ],
  };
  const untouched = JSON.stringify(source);
  let rounded = 0;
  const doc = canonicalizeNodeText(
    source,
    precisionPolicy(() => {
      rounded += 1;
    }),
  );
  expect(rounded).toBeGreaterThanOrEqual(5);
  canonicalizeNodeText(
    doc,
    precisionPolicy(() => {
      throw new Error('canonical text lost precision');
    }),
  );
  const parsed = parseRichText(printRichText(doc), false);
  expect(parsed.errors).toEqual([]);
  expect(parsed.doc).toEqual(doc);
  expect(JSON.stringify(source)).toBe(untouched);
  const list = doc.content![0]!;
  const item = list.content![0]!;
  const paragraph = item.content![0]!;
  expect(item.attrs?.listSpacing).toBe(8.1235);
  expect(paragraph.attrs?.paragraphSpacing).toBe(12.1235);
  expect(paragraph.attrs?.paragraphIndent).toBe(2.1235);
  expect(paragraph.content).toHaveLength(1);
  expect(paragraph.content![0]!.text).toBe('onetwo');
  expect(paragraph.content![0]!.marks).toContainEqual(
    mark('fontSize', 20.1235),
  );
});

describe('text precision policy', () => {
  const lossOf = (doc: unknown, precision: ProjectionPrecision) => {
    let lost = false;
    canonicalizeNodeText(
      doc,
      precisionPolicy(() => {
        lost = true;
      }, precision),
    );
    return lost;
  };
  const paragraph = (
    attrs: Record<string, unknown>,
    ...content: unknown[]
  ) => ({
    type: 'doc',
    content: [{ type: 'paragraph', attrs, content }],
  });
  const fill = { r: 0.123456, g: 0.2, b: 0.3, a: 1 };

  it('ignores paint-only rounding for geometry and reports it for pixels', () => {
    const doc = paragraph(
      {},
      run('ab', [
        mark('fills', [
          { paint: { type: 'solid', color: fill }, opacity: 1, visible: true },
        ]),
      ]),
    );
    expect(lossOf(doc, 'geometry')).toBe(false);
    expect(lossOf(doc, 'exact')).toBe(true);
    const list = {
      type: 'doc',
      content: [
        {
          type: 'ordered_list',
          attrs: { order: 1.000001 },
          content: [
            {
              type: 'list_item',
              attrs: { listSpacing: 2.000001 },
              content: [paragraph({}, run('x')).content[0]],
            },
          ],
        },
      ],
    };
    expect(lossOf(list, 'geometry')).toBe(false);
    expect(lossOf(list, 'exact')).toBe(true);
  });

  it('reports layout rounding in both modes', () => {
    expect(
      lossOf(
        paragraph({}, run('ab', [mark('fontSize', 13.00001)])),
        'geometry',
      ),
    ).toBe(true);
    expect(
      lossOf(paragraph({}, run('ab', [mark('fontSize', 13.00001)])), 'exact'),
    ).toBe(true);
    expect(
      lossOf(paragraph({ paragraphSpacing: 4.000001 }, run('ab')), 'geometry'),
    ).toBe(true);
  });
});
