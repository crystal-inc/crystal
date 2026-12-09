import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  clusterBootstrap,
  deltaQuantile,
  EXIT,
  evaluateProtocol,
  presentationSummary,
  quantile7,
  seededRandom,
  staleFramesPerInput,
} from '../../scripts/canvasPerfStatistics.mjs';

const close = (actual: number | null, expected: number) =>
  assert.ok(
    actual !== null && Math.abs(actual - expected) < 1e-9,
    `${actual} ≠ ${expected}`,
  );

test('type-7 quantiles match R reference values', () => {
  const hundred = Array.from({ length: 100 }, (_, i) => 100 - i); // order-free
  close(quantile7(hundred, 0.5), 50.5);
  close(quantile7(hundred, 0.95), 95.05);
  close(quantile7(hundred, 0.99), 99.01);
  close(quantile7([1, 2, 4, 8], 0.95), 7.4);
  assert.equal(quantile7([42], 0.95), 42);
  assert.equal(quantile7([], 0.95), null);
});

test('the seeded generator reproduces its sequence and stays in [0, 1)', () => {
  const a = seededRandom(7);
  const b = seededRandom(7);
  const values = Array.from({ length: 1000 }, () => a());
  assert.deepEqual(
    values,
    Array.from({ length: 1000 }, () => b()),
  );
  assert.ok(values.every((v) => v >= 0 && v < 1));
  assert.notDeepEqual(
    values.slice(0, 5),
    Array.from({ length: 5 }, seededRandom(8)),
  );
});

test('cluster bootstrap resamples turns: a between-turn shift widens the interval', () => {
  const turn = (center: number) =>
    Array.from({ length: 50 }, (_, i) => center + (i % 5));
  const stable = {
    a: [turn(10), turn(10), turn(10)],
    b: [turn(14), turn(14), turn(14)],
  };
  const shifting = {
    a: [turn(10), turn(10), turn(10)],
    b: [turn(4), turn(14), turn(24)],
  };
  const p95 = deltaQuantile(0.95);
  const narrow = clusterBootstrap(stable.a, stable.b, p95, {
    reps: 500,
    seed: 3,
  });
  const wide = clusterBootstrap(shifting.a, shifting.b, p95, {
    reps: 500,
    seed: 3,
  });
  close(narrow.estimate, 4);
  close(narrow.lower, 4);
  close(narrow.upper, 4);
  assert.ok(wide.upper! - wide.lower! > 10, JSON.stringify(wide));
  // Same seed, same interval.
  assert.deepEqual(
    clusterBootstrap(shifting.a, shifting.b, p95, { reps: 500, seed: 3 }),
    wide,
  );
});

test('M2 counts presentations after the input that do not contain it', () => {
  const presentations = [
    { frameId: 1, presentedAtMs: 100, containedInputSeq: 1 },
    { frameId: 2, presentedAtMs: 116, containedInputSeq: 1 }, // stale for input 2
    { frameId: 3, presentedAtMs: 133, containedInputSeq: 1 }, // stale for input 2
    { frameId: 4, presentedAtMs: 150, containedInputSeq: 2 },
  ];
  assert.deepEqual(
    staleFramesPerInput(
      [
        { inputSeq: 1, frameId: 1, latestNativeInputMs: 95 },
        { inputSeq: 2, frameId: 4, latestNativeInputMs: 105 },
      ],
      presentations,
    ),
    [0, 2],
  );
});

test('ticketed stale evidence uses the frame composition, display time and the latest input clock bound', () => {
  const input = { inputSeq: 4, frameId: 9, latestNativeInputMs: 105 };
  const presentations = [
    { frameId: 9, presentedAtMs: 120, containedInputSeq: 5, demand: 'clock' },
    { frameId: 4, presentedAtMs: 105, containedInputSeq: 1, demand: 'fresh' }, // clock boundary
    { frameId: 6, presentedAtMs: 110, containedInputSeq: 2, demand: null }, // definitely stale
    {
      frameId: 8,
      presentedAtMs: 118,
      containedInputSeq: 4,
      demand: 'continuation',
    },
  ];
  const summary = {
    presentationCoverage: 'ticketed',
    clockOffset: { lower: 0, upper: 1 },
    duringAgent: { inconsistent: 0, raw: [input] },
    presentations,
  };
  assert.deepEqual(presentationSummary(summary), {
    coverage: 'ticketed',
    counts: [1],
    demand: { clock: 1, fresh: 1, readback: 1, continuation: 1 },
  });
  for (const partial of [
    { clockOffset: null },
    { clockOffset: { lower: 2, upper: 1 } },
    { presentations: [] },
    { presentations: [null] },
    { presentations: presentations.slice(1) },
    { presentations: [...presentations, presentations[0]] },
    { presentations: [...presentations, { frameId: 7, presentedAtMs: 113 }] }, // v1
    { duringAgent: { inconsistent: 1, raw: [input] } },
    { presentationCoverage: undefined },
    { duringAgent: { inconsistent: 0, raw: [] } },
  ])
    assert.equal(presentationSummary({ ...summary, ...partial }).counts, null);
});

/** A synthetic ABBA report: 3 processes × 4 blocks, 40 inputs per turn. */
function report({
  agentShift = 0,
  blocks = 12,
  inputs = 40,
  aaShift = 0,
  gateFails = false,
  ticketed = false,
}) {
  const steps: unknown[] = [];
  const agentMutations: Record<string, unknown> = {};
  const protocolBlocks = [];
  for (let index = 0; index < blocks; index++) {
    const order =
      index % 2
        ? ['agent', 'plain', 'plain', 'agent']
        : ['plain', 'agent', 'agent', 'plain'];
    let slot = 0;
    const turns = order.map((arm, position) => {
      const label = `pan-staged-insert-${arm}-T750-b${index}-${position}`;
      const shift = arm === 'agent' ? agentShift : slot === 1 ? aaShift : 0;
      const raw = Array.from({ length: inputs }, (_, i) => ({
        inputSeq: i + 1,
        frameId: i + 1,
        inputMs: 1000 + i * 16,
        latestNativeInputMs: 1002 + i * 16,
        lower: 8 + (i % 10) + shift,
        upper: 10 + (i % 10) + shift,
      }));
      steps.push({
        label,
        summary: {
          frames: { gaps: { count: 1, p50: 16, p95: 16, max: 16 } },
          engine: { fields: {} },
          input: {},
          latency: {},
          inputPresentation: {
            ...(ticketed
              ? {
                  presentationCoverage: 'ticketed',
                  presentations: raw.map((r) => ({
                    frameId: r.frameId,
                    presentedAtMs: r.inputMs + 25,
                    demand: 'fresh',
                    containedInputSeq: r.inputSeq,
                  })),
                }
              : {}),
            outstanding: 0,
            clockOffset: { lower: 0, upper: 1 },
            duringAgent: { inconsistent: 0, raw },
          },
        },
      });
      agentMutations[label] = {
        legStarts: [1000],
        writes: Array.from({ length: 16 }, (_, k) => ({
          index: k,
          backlog: 1,
          latenessMs: 3,
          finishedAt: 1,
        })),
      };
      const turn = {
        label,
        arm,
        periodMs: 750,
        gesture: 'pan',
        aaSlot: arm === 'plain' ? slot : undefined,
      };
      if (arm === 'plain') slot++;
      return turn;
    });
    protocolBlocks.push({
      index,
      process: index % 3,
      loadGate: { passed: !gateFails },
      turns,
    });
  }
  return {
    protocol: { seed: 11, blocks: protocolBlocks },
    steps,
    agentMutations,
  };
}

test('the protocol passes when the agent arm matches the plain arm', () => {
  const verdict = evaluateProtocol(report({}), { reps: 200 });
  assert.deepEqual(verdict.invalid, []);
  assert.deepEqual(verdict.failed, []);
  assert.equal(verdict.exitCode, EXIT.pass);
  const [comparison] = verdict.comparisons;
  assert.equal(comparison!.arms.agent.inputs, 960);
  assert.equal(comparison!.arms.agent.turns, 24);
  close(comparison!.delta.upper.estimate, 0);
});

test('a slower agent arm fails the threshold with exit code 1', () => {
  const verdict = evaluateProtocol(report({ agentShift: 12 }), { reps: 200 });
  assert.equal(verdict.exitCode, EXIT.threshold);
  assert.ok(verdict.failed.some((reason: string) => reason.includes('Δp95')));
});

test('an A/A difference, a small sample or a failed load gate withholds the verdict', () => {
  assert.ok(
    evaluateProtocol(report({ aaShift: 6 }), { reps: 50 }).invalid.some(
      (r: string) => r.includes('A/A'),
    ),
  );
  const small = evaluateProtocol(report({ blocks: 2, inputs: 10 }), {
    reps: 50,
  });
  assert.equal(small.exitCode, EXIT.invalid);
  assert.ok(small.invalid.some((r: string) => r.includes('inputs')));
  assert.ok(small.invalid.some((r: string) => r.includes('turns')));
  assert.ok(small.invalid.some((r: string) => r.includes('processes')));
  assert.ok(
    evaluateProtocol(report({ gateFails: true }), { reps: 50 }).invalid.some(
      (r: string) => r.includes('load gate'),
    ),
  );
});

test('the summary script prints the protocol and exits with its verdict', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'canvas-perf-protocol-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const script = fileURLToPath(
    new URL('../../scripts/summarizeCanvasPerf.mjs', import.meta.url),
  );
  const write = (name: string, body: unknown) => {
    const path = join(directory, name);
    writeFileSync(
      path,
      JSON.stringify({ sceneId: 'modern-1k', ...(body as object) }),
    );
    return path;
  };
  const passing = execFileSync(
    process.execPath,
    [script, write('pass.json', report({})), '--reps', '100'],
    { encoding: 'utf8' },
  );
  assert.match(
    passing,
    /protocol · seed 11 · bootstrap 100 by turn · processes 3/,
  );
  assert.match(passing, /T=750 pan\s+agent\s+24\s+960/);
  assert.match(passing, /verdict: pass/);
  const ticketed = execFileSync(
    process.execPath,
    [
      script,
      write('ticketed.json', report({ ticketed: true })),
      '--reps',
      '10',
    ],
    { encoding: 'utf8' },
  );
  assert.match(ticketed, /ticketed\s+40\s+1\.0\s+1\.0\s+fresh=40/);
  assert.match(ticketed, /M2 gate unavailable/);
  assert.doesNotMatch(ticketed, /FAIL .*M2/);
  const failing = spawnSync(
    process.execPath,
    [script, write('fail.json', report({ agentShift: 12 })), '--reps', '100'],
    { encoding: 'utf8' },
  );
  assert.equal(failing.status, EXIT.threshold);
  assert.match(failing.stdout, /FAIL T=750 pan: Δp95/);
});
