import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize, type EvaluationRow } from './metrics';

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
