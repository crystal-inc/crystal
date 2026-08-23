import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_PROFILE_TRACE_LINE_BYTES,
  parseProfileTrace,
  ProfileTraceStreamParser,
  type ProfileTraceParseResult,
} from '../../../src/render-core/trace/analyzer/profileTraceParser';

const encoder = new TextEncoder();

function line(value: Readonly<Record<string, unknown>>): string {
  return `${JSON.stringify(value)}\n`;
}

function v2(
  producerId: number,
  producerSeq: number,
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    v: 2,
    kind: 'canvas-event',
    priority: 'correctness',
    mode: 'light',
    sessionId: 'session-a',
    producerId,
    producerSeq,
    monotonicMs: producerSeq,
    scopeId: 1,
    payload: { kind: 'none' },
    ...overrides,
  };
}

function parseChunks(bytes: Uint8Array, cuts: readonly number[]) {
  const parser = new ProfileTraceStreamParser();
  let cursor = 0;
  for (const size of cuts) {
    parser.push(bytes.subarray(cursor, cursor + size));
    cursor += size;
  }
  parser.push(bytes.subarray(cursor));
  return parser.finish();
}

function stableResult(result: ProfileTraceParseResult): unknown {
  return {
    records: result.records,
    analysisRecords: result.analysisRecords,
    issues: result.issues,
    graph: result.graph,
    capabilities: result.capabilities,
  };
}

describe('ProfileTraceStreamParser', () => {
  it('is invariant at every byte boundary, including inside Unicode', () => {
    const input = `${line(
      v2(1, 1, {
        kind: 'future-event',
        payload: { kind: 'future-payload', note: 'żółw 🐢' },
      }),
    )}${line(v2(2, 1, { causeRef: { producerId: 1, producerSeq: 1 } }))}`;
    const bytes = encoder.encode(input);
    const expected = stableResult(parseProfileTrace(bytes));

    for (let split = 0; split <= bytes.length; split += 1) {
      expect(stableResult(parseChunks(bytes, [split]))).toEqual(expected);
    }
  });

  it('accepts a valid unterminated value and reports a truncated final fragment once', () => {
    const valid = JSON.stringify(v2(1, 1));
    expect(parseProfileTrace(valid).records).toHaveLength(1);
    expect(parseProfileTrace(valid).issues).toEqual([]);

    const truncated = `${line(v2(1, 1))}{"v":2,"kind":"profiler-health"`;
    const result = parseProfileTrace(truncated);
    expect(result.records).toHaveLength(1);
    expect(result.issues).toMatchObject([
      { kind: 'interrupted-session', lineNumber: 2 },
    ]);
  });

  it('bounds an oversized line, skips it, and resumes at the next newline', () => {
    const oversized = encoder.encode(
      `${'x'.repeat(MAX_PROFILE_TRACE_LINE_BYTES + 1)}\n${line(v2(1, 1))}`,
    );
    const parser = new ProfileTraceStreamParser();
    for (let cursor = 0; cursor < oversized.length; cursor += 8191) {
      parser.push(oversized.subarray(cursor, cursor + 8191));
      expect(parser.retainedByteLength).toBeLessThanOrEqual(
        MAX_PROFILE_TRACE_LINE_BYTES,
      );
    }
    const result = parser.finish();

    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.lineNumber).toBe(2);
    expect(result.issues).toMatchObject([
      { kind: 'oversized-line', lineNumber: 1 },
    ]);
  });

  it('recovers after a complete malformed/invalid line with safe coordinates', () => {
    const result = parseProfileTrace(
      `${line(v2(1, 1))}{not json}\n${line({
        v: 2,
        kind: 'frame-summary',
        sessionId: 'session-a',
        producerId: 2,
        producerSeq: 7,
      })}${line(v2(1, 2))}`,
    );

    expect(result.records).toHaveLength(2);
    expect(result.issues).toMatchObject([
      { kind: 'malformed-line', lineNumber: 2 },
      {
        kind: 'invalid-record-shape',
        lineNumber: 3,
        producerRef: { producerId: 2, producerSeq: 7 },
      },
    ]);
    expect(result.records.at(-1)?.lineNumber).toBe(4);
  });

  it('reads all five v1 shapes and keeps v2 writer records distinct', () => {
    const values = [
      {
        v: 1,
        kind: 'session-start',
        sessionId: 'legacy',
        seq: 0,
        startedAtUnixMs: 1,
        platform: 'macos',
        build: 'dev',
      },
      {
        v: 1,
        kind: 'react-commit',
        sessionId: 'legacy',
        seq: 1,
        timestampMs: 1,
        boundaryId: 'editor',
        phase: 'update',
        actualDurationMs: 1,
        baseDurationMs: 1,
        startTimeMs: 0,
        commitTimeMs: 1,
      },
      {
        v: 1,
        kind: 'render-frame',
        sessionId: 'legacy',
        seq: 2,
        timestampMs: 2,
        frame: { v: 1 },
      },
      {
        v: 1,
        kind: 'records-dropped',
        sessionId: 'legacy',
        seq: 3,
        timestampMs: 3,
        source: 'pending-queue',
        count: 2,
      },
      {
        v: 1,
        kind: 'session-stop',
        sessionId: 'legacy',
        seq: 4,
        finishedAtUnixMs: 4,
        reactCommitCount: 1,
        renderFrameCount: 1,
        droppedCount: 2,
      },
      {
        v: 2,
        kind: 'session-start',
        sessionId: 'modern',
        seq: 0,
        producerId: 4,
        producerSeq: 1,
        startedAtUnixMs: 1,
        platform: 'macos',
        build: 'dev',
      },
      {
        v: 2,
        kind: 'session-stop',
        sessionId: 'modern',
        seq: 1,
        producerId: 4,
        producerSeq: 2,
        finishedAtUnixMs: 2,
        reactCommitCount: 0,
        renderFrameCount: 0,
        droppedCount: 0,
        persistenceHealth: { degraded: false },
      },
    ];
    const result = parseProfileTrace(values.map(line).join(''));

    expect(result.records.map((record) => record.category)).toEqual([
      'v1-session',
      'v1-measurement',
      'v1-measurement',
      'v1-measurement',
      'v1-session',
      'v2-session',
      'v2-session',
    ]);
    expect(
      result.records.slice(0, 5).every((record) => !record.producerRef),
    ).toBe(true);
    expect(result.records[5]?.producerRef).toEqual({
      producerId: 4,
      producerSeq: 1,
    });
  });

  it('preserves opaque additive records and unsupported JSON/binary versions', () => {
    const result = parseProfileTrace(
      [
        v2(1, 1, {
          kind: 'future-kind',
          futureField: { retained: true },
        }),
        v2(1, 2, { payload: { kind: 'future-payload', retained: true } }),
        v2(1, 3, {
          binaryVersion: 99,
          payload: { kind: 'none', binaryVersion: 98 },
        }),
        { v: 99, kind: 'future', sessionId: 'future-session', data: 'kept' },
      ]
        .map(line)
        .join(''),
    );

    expect(result.records.map((record) => record.category)).toEqual([
      'opaque-v2',
      'opaque-v2',
      'v2-causal',
      'opaque-version',
    ]);
    expect(result.records[0]?.value).toMatchObject({
      futureField: { retained: true },
    });
    expect(result.issues.map((issue) => issue.kind)).toEqual([
      'unsupported-binary-version',
      'unsupported-binary-version',
      'unsupported-json-version',
    ]);
    expect(Object.isFrozen(result.records[0]?.value)).toBe(true);
    expect(Object.isFrozen(result.records[0]?.value.futureField)).toBe(true);
  });

  it('resolves only generated sites and rejects unsafe identities without coercion', () => {
    const result = parseProfileTrace(
      [
        v2(1, 1, { siteId: 1 }),
        v2(1, 2, { siteId: 999 }),
        v2(0, 3),
        v2(1, 0),
        v2(1, Number.MAX_SAFE_INTEGER + 1),
        v2(1, 4, { siteId: -1 }),
      ]
        .map(line)
        .join(''),
    );

    expect(result.records).toHaveLength(2);
    expect(result.records[0]?.site?.key).toBe('ts.profile.session-start');
    expect(result.records[1]).toMatchObject({ siteId: 999, site: null });
    expect(result.issues.map((issue) => issue.kind)).toEqual([
      'unknown-site-id',
      'invalid-record-shape',
      'invalid-record-shape',
      'invalid-record-shape',
      'invalid-record-shape',
    ]);
  });

  it('validates producer-local gaps, duplicates, and regressions only after parsing', () => {
    const result = parseProfileTrace(
      [v2(1, 1), v2(2, 1), v2(1, 4), v2(2, 2), v2(1, 4), v2(1, 2)]
        .map(line)
        .join(''),
    );
    const sequenceIssues = result.issues.filter((issue) =>
      issue.kind.startsWith('sequence-'),
    );

    expect(sequenceIssues).toMatchObject([
      {
        kind: 'sequence-gap',
        producerId: 1,
        startProducerSeq: 3,
        endProducerSeq: 3,
        missingCount: 1,
      },
      {
        kind: 'sequence-duplicate',
        producerRef: { producerId: 1, producerSeq: 4 },
      },
      {
        kind: 'sequence-regression',
        producerRef: { producerId: 1, producerSeq: 2 },
      },
    ]);
    expect(sequenceIssues.some((issue) => issue.producerId === 2)).toBe(false);
  });

  it('builds a full graph with forward refs and deduplicated additive causes', () => {
    const result = parseProfileTrace(
      [
        v2(2, 1, {
          causeRef: { producerId: 1, producerSeq: 2 },
          causeRefs: [
            { producerId: 1, producerSeq: 2 },
            { producerId: 1, producerSeq: 2 },
            { producerId: 9, producerSeq: 9 },
          ],
          commitRef: { producerId: 1, producerSeq: 2 },
        }),
        v2(1, 2),
      ]
        .map(line)
        .join(''),
    );

    expect(result.graph.nodes).toHaveLength(2);
    expect(result.graph.edges).toMatchObject([
      {
        from: { producerId: 2, producerSeq: 1 },
        to: { producerId: 1, producerSeq: 2 },
        resolved: true,
      },
      {
        from: { producerId: 2, producerSeq: 1 },
        to: { producerId: 9, producerSeq: 9 },
        resolved: false,
      },
    ]);
    expect(
      result.issues.filter((issue) => issue.kind === 'broken-cause-ref'),
    ).toMatchObject([
      {
        producerRef: { producerId: 2, producerSeq: 1 },
        targetRef: { producerId: 9, producerSeq: 9 },
      },
    ]);
  });

  it('retains raw repeated native frames but deduplicates the analysis view', () => {
    const result = parseProfileTrace(
      [
        v2(2, 1, { kind: 'frame-summary', nativeFrameId: 42, siteId: 6 }),
        v2(2, 2, { kind: 'frame-summary', nativeFrameId: 42, siteId: 6 }),
        v2(3, 1, { kind: 'frame-summary', nativeFrameId: 42, siteId: 6 }),
        v2(2, 3, { kind: 'frame-summary', nativeFrameId: 0, siteId: 6 }),
      ]
        .map(line)
        .join(''),
    );

    expect(result.records).toHaveLength(4);
    expect(result.analysisRecords.map((record) => record.producerRef)).toEqual([
      { producerId: 2, producerSeq: 1 },
      { producerId: 3, producerSeq: 1 },
      { producerId: 2, producerSeq: 3 },
    ]);
  });

  it('keeps all six capability states distinct with deterministic precedence', () => {
    const result = parseProfileTrace(
      [
        v2(1, 1, { kind: 'trace-capabilities', subject: 'session' }),
        v2(1, 2, {
          kind: 'profiler-health',
          subject: 'profiler',
          payload: {
            kind: 'metrics',
            facts: [{ kind: 'number', metricId: 44, value: 0 }],
          },
        }),
        v2(1, 3, {
          subject: 'text',
          reason: 'unsupported-capability',
        }),
        v2(1, 4, {
          kind: 'records-dropped',
          subject: 'queue',
          scopeId: 55,
          payload: {
            kind: 'records-dropped',
            drops: [{ scopeId: 55, priority: 'health', count: 1 }],
          },
        }),
        v2(1, 5, { siteId: 999 }),
        v2(1, 6, {
          subject: 'text',
          count: 0,
          payload: { kind: 'none' },
        }),
      ]
        .map(line)
        .join(''),
    );
    const byKey = new Map(
      result.capabilities.map((entry) => [entry.key, entry]),
    );

    expect(new Set(result.capabilities.map((entry) => entry.state))).toEqual(
      new Set([
        'observed',
        'unsupported',
        'not-recorded',
        'dropped',
        'corrupt',
        'observed-zero',
      ]),
    );
    expect(byKey.get('producer:1:subject:text')?.state).toBe('unsupported');
    expect(byKey.get('producer:1:scope:55')?.state).toBe('dropped');
    expect(byKey.get('site:999')?.state).toBe('corrupt');
    expect(byKey.get('producer:1:metric:44')?.state).toBe('observed-zero');
    expect(byKey.get('producer:1:binary-version')?.state).toBe('not-recorded');
  });

  it('distinguishes literal zero from unrecorded sink counters', () => {
    const result = parseProfileTrace(
      line(
        v2(3, 1, {
          kind: 'profiler-health',
          reason: 'heartbeat-missing',
          count: 0,
        }),
      ),
    );
    const byKey = new Map(
      result.capabilities.map((entry) => [entry.key, entry.state]),
    );

    expect(byKey.get('producer:3:metric:sink-full-loss')).toBe('observed-zero');
    expect(byKey.get('producer:3:metric:sink-closed-loss')).toBe(
      'not-recorded',
    );
    expect(result.issues.some((issue) => issue.kind === 'sequence-gap')).toBe(
      false,
    );
  });

  it('parses the mixed checked-in fixture and preserves its intentional evidence', () => {
    const fixture = readFileSync(
      join(
        process.cwd(),
        '__tests__/render-core/trace/fixtures/mixed-v1-v2-truncated.ndjson',
      ),
    );
    const result = parseProfileTrace(fixture);

    expect({
      records: result.records.length,
      analysisRecords: result.analysisRecords.length,
      categories: result.records.map((record) => record.category),
      issueKinds: result.issues.map((issue) => issue.kind),
    }).toEqual({
      records: 10,
      analysisRecords: 9,
      categories: [
        'v1-session',
        'v1-measurement',
        'v2-session',
        'v2-causal',
        'opaque-v2',
        'v2-causal',
        'v2-causal',
        'v2-causal',
        'v1-measurement',
        'v1-measurement',
      ],
      issueKinds: [
        'invalid-record-shape',
        'unknown-site-id',
        'interrupted-session',
        'sequence-gap',
        'sequence-gap',
        'broken-cause-ref',
      ],
    });
  });

  it('is available from the package trace boundary', async () => {
    const boundary = await import('@repo/renderer/render-core/trace');
    expect(boundary.parseProfileTrace).toBe(parseProfileTrace);
    expect(boundary.ProfileTraceStreamParser).toBe(ProfileTraceStreamParser);
  });
});

describe('profile trace parser properties', () => {
  it('matches an independent producer-gap model under arbitrary chunking', () => {
    const sequences = fc.uniqueArray(fc.integer({ min: 1, max: 12 }), {
      maxLength: 7,
    });
    fc.assert(
      fc.property(
        sequences,
        sequences,
        fc.array(fc.integer({ min: 1, max: 17 }), { maxLength: 20 }),
        (leftValues, rightValues, chunkSizes) => {
          const left = [...leftValues].sort((a, b) => a - b);
          const right = [...rightValues].sort((a, b) => a - b);
          const input = [
            ...left.map((seq) => v2(1, seq)),
            ...right.map((seq) => v2(2, seq)),
          ]
            .map(line)
            .join('');
          const bytes = encoder.encode(input);
          const result = parseChunks(bytes, chunkSizes);

          const expected = [
            ...independentGaps(1, left),
            ...independentGaps(2, right),
          ];
          const actual = result.issues
            .filter((issue) => issue.kind === 'sequence-gap')
            .map((issue) => ({
              producerId: issue.producerId,
              startProducerSeq: issue.startProducerSeq,
              endProducerSeq: issue.endProducerSeq,
              missingCount: issue.missingCount,
            }));

          expect(actual).toEqual(expected);
          expect(stableResult(result)).toEqual(
            stableResult(parseProfileTrace(bytes)),
          );
        },
      ),
      { numRuns: 150 },
    );
  });
});

function independentGaps(producerId: number, values: readonly number[]) {
  const gaps: Array<{
    producerId: number;
    startProducerSeq: number;
    endProducerSeq: number;
    missingCount: number;
  }> = [];
  if (values[0] !== undefined && values[0] > 1) {
    gaps.push({
      producerId,
      startProducerSeq: 1,
      endProducerSeq: values[0] - 1,
      missingCount: values[0] - 1,
    });
  }
  for (let index = 1; index < values.length; index += 1) {
    const previous = values[index - 1]!;
    const current = values[index]!;
    if (current <= previous + 1) continue;
    gaps.push({
      producerId,
      startProducerSeq: previous + 1,
      endProducerSeq: current - 1,
      missingCount: current - previous - 1,
    });
  }
  return gaps;
}
