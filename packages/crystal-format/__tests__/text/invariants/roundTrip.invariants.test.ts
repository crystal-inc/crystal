import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { documentEquals } from '../../../src/model/document';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import {
  canonicalizeTextDoc,
  parseRichText,
  printRichText,
} from '../../../src/text/richText';
import { readAttrValue } from '../../../src/text/values';
import { PROPERTY_TIMEOUT_MS, documentArb, textDocArb } from './_arbitraries';

it.prop([documentArb], { numRuns: 150 })(
  'parse(print(doc)) is doc, strictly and without diagnostics',
  (doc) => {
    const printed = print(doc);
    const result = parse(printed, { mode: 'strict' });
    expect(result.diagnostics).toEqual([]);
    expect(documentEquals(result.doc, doc)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([documentArb], { numRuns: 100 })(
  'print is a fixed point: print(parse(print(doc))) === print(doc)',
  (doc) => {
    const printed = print(doc);
    expect(print(parse(printed, { mode: 'strict' }).doc)).toBe(printed);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([documentArb], { numRuns: 100 })(
  'a printed behavior or prototype value never carries a raw <',
  (doc) => {
    const printed = print(doc);
    for (const marker of [' behavior=', ' prototype=']) {
      for (
        let at = printed.indexOf(marker);
        at >= 0;
        at = printed.indexOf(marker, at + 1)
      ) {
        const start = at + marker.length;
        const read = readAttrValue(printed, start, false);
        expect('error' in read).toBe(false);
        expect(printed.slice(start, read.end)).not.toContain('<');
      }
    }
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([documentArb], { numRuns: 60 })(
  'lenient parse of a prefix never throws and yields only complete nodes',
  (doc) => {
    const printed = print(doc);
    const cut = Math.floor(printed.length / 2);
    const result = parse(printed.slice(0, cut), { mode: 'lenient' });
    for (const id of result.doc.nodes.keys())
      expect(doc.nodes.has(id)).toBe(true);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop([textDocArb], { numRuns: 200 })(
  'rich text markup round-trips',
  (textDoc) => {
    const printed = printRichText(textDoc);
    const parsed = parseRichText(printed, false);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(textDoc);
  },
  PROPERTY_TIMEOUT_MS,
);

it.prop(
  [
    fc.tuple(
      fc.integer({ min: 0, max: 255 }),
      fc.integer({ min: 0, max: 255 }),
      fc.integer({ min: 0, max: 255 }),
    ),
    fc.integer({ min: 0, max: 10000000 }),
  ],
  { numRuns: 100 },
)(
  'live colour and spacing precision has a stable canonical rich-text round trip',
  ([r, g, b], spacing) => {
    const doc = canonicalizeTextDoc({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { paragraphSpacing: spacing / 1000000 },
          content: [
            {
              type: 'text',
              text: 'Precise',
              marks: [
                {
                  type: 'fills',
                  attrs: {
                    value: [
                      {
                        referenceId: 'paint',
                        paint: {
                          type: 'solid',
                          color: { r: r / 255, g: g / 255, b: b / 255, a: 1 },
                        },
                        opacity: 1,
                        visible: true,
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    });
    expect(canonicalizeTextDoc(doc)).toEqual(doc);
    const parsed = parseRichText(printRichText(doc), false);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(doc);
  },
  PROPERTY_TIMEOUT_MS,
);
