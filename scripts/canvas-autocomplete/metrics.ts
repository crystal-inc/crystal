export interface EvaluationRow {
  fixture: string;
  useful: boolean;
  candidate: boolean;
  selected: boolean;
  reason: string;
  elapsedMs: number;
  inputTokens: number;
  providerCalled: boolean;
  model?: string | null;
}

function latency(values: number[]) {
  values.sort((a, b) => a - b);
  const percentile = (p: number) =>
    values.length ? values[Math.ceil(p * values.length) - 1]! : null;
  return { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99) };
}

export function summarize(rows: readonly EvaluationRow[]) {
  const calls = rows.filter((row) => row.providerCalled);
  const failures = rows.filter((row) =>
    [
      'timeout',
      'rate-limited',
      'invalid-response',
      'provider-error',
      'unavailable',
    ].includes(row.reason),
  );
  const inputTokens = rows.reduce((total, row) => total + row.inputTokens, 0);
  return {
    checkpoints: rows.length,
    usefulCheckpoints: rows.filter((row) => row.useful).length,
    candidates: rows.filter((row) => row.candidate).length,
    usefulSuggestions: rows.filter((row) => row.selected && row.useful).length,
    falseSuggestions: rows.filter((row) => row.selected && !row.useful).length,
    abstentions: rows.filter((row) => !row.selected).length,
    failures: failures.length,
    providerCalls: calls.length,
    providerLatencyMs: latency(calls.map((row) => row.elapsedMs)),
    allCheckpointLatencyMs: latency(rows.map((row) => row.elapsedMs)),
    inputTokens,
    estimatedKnownCostUsd: Number(
      ((inputTokens * 0.042) / 1_000_000).toFixed(9),
    ),
    callsWithUnknownUsage: calls.filter((row) => row.inputTokens === 0).length,
  };
}

export interface ExpectedOutcome {
  readonly targetId: string;
  readonly operation: string;
  readonly after: unknown;
}
export interface WireRecall {
  readonly onWire: boolean;
  readonly questionIndex: number | null;
  readonly optionIndex: number | null;
}

/** Did the change we expect the designer to want reach the model at all? */
export function wireRecall(
  questions: readonly {
    targetId: string;
    operation: string;
    options: readonly { exactChange?: string }[];
  }[],
  expected: ExpectedOutcome,
): WireRecall {
  const questionIndex = questions.findIndex(
    (q) => q.targetId === expected.targetId && q.operation === expected.operation,
  );
  if (questionIndex === -1)
    return { onWire: false, questionIndex: null, optionIndex: null };
  const wanted = JSON.stringify(expected.after);
  const optionIndex = questions[questionIndex]!.options.findIndex(
    (option) =>
      !!option.exactChange &&
      JSON.stringify(JSON.parse(option.exactChange).after) === wanted,
  );
  return {
    onWire: optionIndex !== -1,
    questionIndex,
    optionIndex: optionIndex === -1 ? null : optionIndex,
  };
}
