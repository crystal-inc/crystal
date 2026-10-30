import { expect, it } from 'vitest';
import { extractCssImportUrls } from '../src/resources/css-import-urls';
import { CSS_IMPORT_CASES } from './_cssImportCases';

it('reads imports with no separating space, comments and conditional suffixes', () => {
  expect(
    extractCssImportUrls(String.raw`@charset "UTF-8";
@layer reset,brand;
@import"./no-space.css";
@import/**/url("./comment.css") layer(brand) supports(display:grid) screen and (min-width:1px);
@\69mport './e\73 caped.css' print;
body{color:red}`),
  ).toEqual(['./no-space.css', './comment.css', './escaped.css']);
});

it.each(CSS_IMPORT_CASES)(
  'extracts only real imports: $name',
  ({ css, hrefs }) => {
    expect(extractCssImportUrls(css)).toEqual(hrefs);
  },
);

it('honors the caller import cap and bounds the default result', () => {
  const source = Array.from(
    { length: 70 },
    (_, index) => `@import"${index}.css";`,
  ).join('');
  expect(extractCssImportUrls(source, 2)).toEqual(['0.css', '1.css']);
  expect(extractCssImportUrls(source)).toHaveLength(64);
  expect(extractCssImportUrls(source, 0)).toEqual([]);
  expect(extractCssImportUrls(source, -1)).toEqual([]);
  expect(extractCssImportUrls(source, NaN)).toEqual([]);
});
