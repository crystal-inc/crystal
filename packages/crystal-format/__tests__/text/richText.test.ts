import { describe, expect, it } from 'vitest';
import { hexToRgba, solidFill } from '@repo/paint';
import {
  canonicalizeTextDoc,
  parseRichText,
  printRichText,
} from '../../src/text/richText';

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
        para([run('two', [mark('fills', [solidFill(hexToRgba('#ff0000'))]), mark('fontSize', 12)])], {
          textAlign: 'right',
          paragraphSpacing: 8,
        }),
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
  const source = '<span fill="#ff0000">red</span> inherited <span fill={[]}>clear</span>';
  const parsed = parseRichText(source, false);
  expect(parsed.errors).toEqual([]);
  expect(parsed.doc.content![0]!.content![0]!.marks).toEqual([
    mark('fills', [solidFill(hexToRgba('#ff0000'))]),
  ]);
  expect(parsed.doc.content![0]!.content![1]!.marks).toBeUndefined();
  expect(parsed.doc.content![0]!.content![2]!.marks).toEqual([mark('fills', [])]);
  expect(printRichText(parsed.doc)).toBe(source);
});

it('rejects the removed color span attribute and malformed Fill arrays', () => {
  expect(parseRichText('<span color="#ff0000">old</span>', false).errors).not.toEqual([]);
  expect(parseRichText('<span fill={[{"paint":{"type":"bogus"}}]}>bad</span>', false).errors).not.toEqual([]);
});
