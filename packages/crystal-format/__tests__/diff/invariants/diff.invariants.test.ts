import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { applyPatchToModel } from '../../../src/diff/applyToModel';
import { diff } from '../../../src/diff/diff';
import { documentEquals } from '../../../src/model/document';
import { documentArb } from '../../text/invariants/_arbitraries';

it.prop([documentArb], { numRuns: 100 })('diff(doc, doc) is empty', (doc) => {
  expect(diff(doc, doc)).toEqual([]);
});

it.prop([documentArb, documentArb], { numRuns: 150 })('applyPatchToModel(a, diff(a, b)) equals b', (a, b) => {
  expect(documentEquals(applyPatchToModel(a, diff(a, b)), b)).toBe(true);
});

it.prop([fc.tuple(documentArb, documentArb)], { numRuns: 60 })('diff is minimal: no op is a no-op against a', ([a, b]) => {
  for (const op of diff(a, b)) {
    if (op.op === 'set') expect(Object.keys(op.attrs).length + op.unset.length).toBeGreaterThan(0);
  }
});
