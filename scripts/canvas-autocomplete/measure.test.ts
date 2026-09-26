import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCases, summarize } from './measure.ts';

test('buildCases yields one insert and one edit case per scene with a token estimate', async () => {
  const cases = await buildCases(['small'], ['insert', 'edit']);
  assert.equal(cases.length, 2);
  assert.ok(cases[0].tokens > 0);
  assert.equal(cases[0].request.shape, 'insert');
  assert.equal(cases[1].request.shape, 'edit');
});

test('summarize computes percentiles and rejection histogram', () => {
  const summary = summarize([
    { totalMs: 100, providerMs: 80, verdicts: ['patch', 'patch', 'unparseable'], winner: 2 },
    { totalMs: 300, providerMs: 250, verdicts: ['unparseable', 'unparseable', 'unparseable'], winner: 'none-valid' },
  ]);
  assert.equal(summary.p50TotalMs, 200);
  assert.equal(summary.unparseableRate, 4 / 6);
  assert.equal(summary.noWinnerRate, 0.5);
  assert.deepEqual(summary.rejections, { unparseable: 4 });
});
