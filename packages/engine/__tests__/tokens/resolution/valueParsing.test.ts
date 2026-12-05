/**
 * The catalogue in `_valueParsingCases.ts`, run.
 *
 * One function drives every row, so a case is added by writing a sentence in
 * the table and nothing else — there is no per-case code to get wrong, and no
 * way for two rows to be checked by two subtly different assertions.
 */
import { describe, expect, it } from 'vitest';
import {
  asTokenResolutionContext,
  resolveTokenValue,
} from '../../../src/tokens/resolution';
import type { TokenValue } from '../../../src/tokens/types';
import {
  ALL_CASES,
  CASE_GROUPS,
  LIBRARY,
  type ValueParsingCase,
} from './_valueParsingCases';

const withoutDocument = asTokenResolutionContext(LIBRARY);

function runCase(testCase: ValueParsingCase): void {
  // Three authoring shapes, one resolver: a source string, a source string
  // carrying a colour modifier, and a composite's parts. They differ in what
  // the user typed, never in what "resolved" means.
  const value = (
    testCase.parts
      ? { type: testCase.type, parts: testCase.parts }
      : testCase.modifier
        ? {
            type: testCase.type,
            source: testCase.input,
            modifier: testCase.modifier,
          }
        : { type: testCase.type, source: testCase.input }
  ) as TokenValue;

  // A row that names a base font size is authored in a DOCUMENT with that
  // setting; one that does not is resolved against the bare token map, which
  // has no document and therefore falls back to `BASE_FONT_SIZE`.
  const context =
    testCase.baseFontSize === undefined
      ? withoutDocument
      : asTokenResolutionContext(LIBRARY, testCase.baseFontSize);
  const result = resolveTokenValue(value, testCase.type, context);

  if ('fails' in testCase.expect) {
    expect.soft(result.kind, label(testCase)).toBe(testCase.expect.fails);
    return;
  }

  expect.soft(
    result.kind,
    result.kind === 'Invalid'
      ? `${label(testCase)}: ${result.reason}`
      : label(testCase),
  ).toBe('Resolved');
  if (result.kind !== 'Resolved') return;
  expect.soft(result.value, label(testCase)).toEqual(testCase.expect.is);
}

function label(testCase: ValueParsingCase): string {
  const outcome =
    'fails' in testCase.expect
      ? testCase.expect.fails
      : JSON.stringify(testCase.expect.is);
  const because = testCase.because ? ` — ${testCase.because}` : '';
  const base =
    testCase.baseFontSize === undefined
      ? ''
      : ` at base ${testCase.baseFontSize}`;
  return `"${testCase.input}" as ${testCase.type}${base} → ${outcome}${because}`;
}

describe('token value parsing', () => {
  for (const { group, cases } of CASE_GROUPS) {
    it(group, () => {
      for (const testCase of cases) {
        try {
          runCase(testCase);
        } catch (cause) {
          expect.soft(
            { threw: true, cause },
            `Unexpected error for ${label(testCase)}`,
          ).toEqual({ threw: false });
        }
      }
    });
  }

  it('the catalogue has no duplicate rows', () => {
    const seen = new Map<string, ValueParsingCase>();
    for (const testCase of ALL_CASES) {
      // The same source at the same type IS a distinct row once a modifier
      // or a different set of parts sits on it — the whole authored value is
      // the identity, not the string alone.
      const key = JSON.stringify([
        testCase.type,
        testCase.input,
        testCase.modifier ?? null,
        testCase.parts ?? null,
        testCase.baseFontSize ?? null,
      ]);
      const previous = seen.get(key);
      expect(
        previous,
        `"${testCase.input}" as ${testCase.type} is listed twice`,
      ).toBeUndefined();
      seen.set(key, testCase);
    }
  });
});
