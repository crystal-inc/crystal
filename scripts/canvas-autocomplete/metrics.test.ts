import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize, wireRecall, type EvaluationRow } from './metrics';

test('counts false suggestions and failures without hiding them from latency', () => {
  const rows: EvaluationRow[] = [
    {
      fixture: 'useful',
      useful: true,
      candidate: true,
      selected: true,
      reason: 'selected',
      elapsedMs: 10,
      inputTokens: 1000,
      providerCalled: true,
    },
    {
      fixture: 'misleading',
      useful: false,
      candidate: true,
      selected: true,
      reason: 'selected',
      elapsedMs: 20,
      inputTokens: 1000,
      providerCalled: true,
    },
    {
      fixture: 'timeout',
      useful: true,
      candidate: true,
      selected: false,
      reason: 'timeout',
      elapsedMs: 800,
      inputTokens: 0,
      providerCalled: true,
    },
    {
      fixture: 'no-candidate',
      useful: false,
      candidate: false,
      selected: false,
      reason: 'no-candidate',
      elapsedMs: 1,
      inputTokens: 0,
      providerCalled: false,
    },
  ];
  const summary = summarize(rows);
  assert.equal(summary.usefulSuggestions, 1);
  assert.equal(summary.falseSuggestions, 1);
  assert.equal(summary.abstentions, 2);
  assert.equal(summary.failures, 1);
  assert.equal(summary.providerCalls, 3);
  assert.equal(summary.providerLatencyMs.p95, 800);
  assert.equal(summary.inputTokens, 2000);
  assert.equal(summary.estimatedKnownCostUsd, 0.000084);
  assert.equal(summary.callsWithUnknownUsage, 1);
});

test('reports whether and where the expected outcome reached the wire', () => {
  const questions = [
    {
      targetId: 'child',
      operation: 'opacity',
      options: [{ exactChange: JSON.stringify({ after: 0.5 }) }],
    },
    {
      targetId: 'target',
      operation: 'cornerRadius',
      options: [
        { exactChange: JSON.stringify({ after: 8 }) },
        { exactChange: JSON.stringify({ after: 16 }) },
        {},
      ],
    },
  ];
  assert.deepEqual(
    wireRecall(questions, { targetId: 'target', operation: 'cornerRadius', after: 16 }),
    { onWire: true, questionIndex: 1, optionIndex: 1 },
  );
  assert.deepEqual(
    wireRecall(questions, { targetId: 'target', operation: 'cornerRadius', after: 24 }),
    { onWire: false, questionIndex: 1, optionIndex: null },
  );
  assert.deepEqual(
    wireRecall(questions, { targetId: 'target', operation: 'opacity', after: 1 }),
    { onWire: false, questionIndex: null, optionIndex: null },
  );
});
