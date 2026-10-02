import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { documentEquals } from '../../../src/model/document';
import { parse } from '../../../src/text/parse';
import { print } from '../../../src/text/print';
import { parseRichText, printRichText } from '../../../src/text/richText';
import { documentArb, textDocArb } from './_arbitraries';

it.prop([documentArb], { numRuns: 150 })('parse(print(doc)) is doc, strictly and without diagnostics', (doc) => {
  const printed = print(doc);
  const result = parse(printed, { mode: 'strict' });
  expect(result.diagnostics).toEqual([]);
  expect(documentEquals(result.doc, doc)).toBe(true);
});

it.prop([documentArb], { numRuns: 100 })('print is a fixed point: print(parse(print(doc))) === print(doc)', (doc) => {
  const printed = print(doc);
  expect(print(parse(printed, { mode: 'strict' }).doc)).toBe(printed);
});

it.prop([documentArb], { numRuns: 60 })('lenient parse of a prefix never throws and yields only complete nodes', (doc) => {
  const printed = print(doc);
  const cut = Math.floor(printed.length / 2);
  const result = parse(printed.slice(0, cut), { mode: 'lenient' });
  for (const id of result.doc.nodes.keys()) expect(doc.nodes.has(id)).toBe(true);
});

it.prop([textDocArb], { numRuns: 200 })('rich text markup round-trips', (textDoc) => {
  const printed = printRichText(textDoc);
  const parsed = parseRichText(printed, false);
  expect(parsed.errors).toEqual([]);
  expect(parsed.doc).toEqual(textDoc);
});
