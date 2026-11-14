import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import { PERF_HARNESS_VERSION } from '../../src/version';

import { baselinePath, serializeBaseline, type BaselineRecord } from '../../src/ci/baselineStore';
import { extractEmbeddedResults } from '../../src/ci/comment';
import type { MeasuredPerfResult, PerfResult } from '../../src/metrics/result';

const CWD = resolve(import.meta.dirname, '../..');

/** Spawns the real CLI as a subprocess (plain node, no editor boot).
 *  `spawnSync` over `execFileSync` so a failing run's stderr is captured
 *  too — see `__tests__/cli/main.test.ts`'s identical note. */
function runCli(args: string[]): { status: number; stdout: string; stderr: string } {
  const result = spawnSync('pnpm', ['exec', 'tsx', 'cli/compare.ts', ...args], {
    cwd: CWD,
    encoding: 'utf8',
  });
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

const rec = (over: Partial<MeasuredPerfResult> = {}): MeasuredPerfResult => ({
  target: 'node-headless',
  scene: 'mixed-1506',
  script: 'marquee',
  phase: 'cold',
  metric: 'deltaBytes',
  label: 'data sent to the renderer',
  value: 100,
  unit: 'bytes',
  lowerIsBetter: true,
  unavailable: false,
  ...over,
});

/** The harness's own `--json` output shape (`src/cli/output.ts`), never a
 *  bare array — this is what R-5 requires `compare.ts` to actually read. */
function headOutput(results: PerfResult[]): unknown {
  return { target: 'node-headless', harnessVersion: PERF_HARNESS_VERSION, results };
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value), 'utf8');
}

function writeBaselineFixture(baselinesDir: string, record: BaselineRecord): void {
  const path = join(baselinesDir, baselinePath(record.sha));
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, serializeBaseline(record), 'utf8');
}

/** Each `it` gets its own tmp dir and removes it in a `finally` — no shared
 *  teardown hook needed. */
function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'perf-compare-cli-'));
}

describe('cli/compare.ts', () => {
  it('renders a normal comparison against a baseline at distance 0', () => {
    const dir = tmp();
    try {
      const baselinesDir = join(dir, 'baselines-checkout');
      writeBaselineFixture(baselinesDir, { sha: 'sha1', harnessVersion: PERF_HARNESS_VERSION, results: [rec({ value: 100 })] });

      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec({ value: 120 })]));

      const outPath = join(dir, 'comment.md');
      const { status, stderr } = runCli([
        '--head', headPath,
        '--out', outPath,
        '--baselines-dir', baselinesDir,
        '--candidates', 'sha1',
      ]);

      expect(status).toBe(0);
      const md = readFileSync(outPath, 'utf8');
      expect(md).toContain('data sent to the renderer');
      expect(md).toContain('100 → 120');
      expect(md).toContain('**1 action got more expensive.**');
      expect(md).not.toContain('No baseline found');
      expect(md).not.toContain('commits back');
      expect(extractEmbeddedResults(md)).toEqual([rec({ value: 120 })]);
      expect(stderr).toContain(`wrote ${outPath}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports "no baseline found" when no candidate has a file', () => {
    const dir = tmp();
    try {
      const baselinesDir = join(dir, 'baselines-checkout'); // never populated
      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec()]));

      const outPath = join(dir, 'comment.md');
      const { status } = runCli([
        '--head', headPath,
        '--out', outPath,
        '--baselines-dir', baselinesDir,
        '--candidates', 'sha1,sha2,sha3',
      ]);

      expect(status).toBe(0);
      const md = readFileSync(outPath, 'utf8');
      expect(md).toContain('No baseline found');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('omitting --baselines-dir entirely also reports "no baseline found"', () => {
    const dir = tmp();
    try {
      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec()]));
      const outPath = join(dir, 'comment.md');

      const { status } = runCli(['--head', headPath, '--out', outPath]);

      expect(status).toBe(0);
      expect(readFileSync(outPath, 'utf8')).toContain('No baseline found');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to a baseline at distance > 0 and names the distance', () => {
    const dir = tmp();
    try {
      const baselinesDir = join(dir, 'baselines-checkout');
      // Only the third (nearest-first) candidate has a recorded baseline.
      writeBaselineFixture(baselinesDir, { sha: 'sha3', harnessVersion: PERF_HARNESS_VERSION, results: [rec({ value: 100 })] });

      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec({ value: 100 })]));
      const outPath = join(dir, 'comment.md');

      const { status } = runCli([
        '--head', headPath,
        '--out', outPath,
        '--baselines-dir', baselinesDir,
        '--candidates', 'sha1,sha2,sha3',
      ]);

      expect(status).toBe(0);
      const md = readFileSync(outPath, 'utf8');
      expect(md).toContain('sha3');
      expect(md).toContain('2 commits back');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('treats a baseline from another harness version as no baseline, exits 0, and logs why', () => {
    const dir = tmp();
    try {
      const baselinesDir = join(dir, 'baselines-checkout');
      const path = join(baselinesDir, baselinePath('sha1'));
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, JSON.stringify({ sha: 'sha1', harnessVersion: 99, results: [rec()] }), 'utf8');

      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec({ value: 120 })]));
      const outPath = join(dir, 'comment.md');

      const { status, stderr } = runCli([
        '--head', headPath,
        '--out', outPath,
        '--baselines-dir', baselinesDir,
        '--candidates', 'sha1',
      ]);

      expect(status).toBe(0);
      const md = readFileSync(outPath, 'utf8');
      expect(md).toContain('No baseline found');
      // Never a delta: comparing across versions is the thing being refused.
      expect(md).not.toContain('100 → 120');
      expect(stderr).toContain('harness version 99');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('treats a malformed baseline file as no baseline, exits 0, and logs why', () => {
    const dir = tmp();
    try {
      const baselinesDir = join(dir, 'baselines-checkout');
      const path = join(baselinesDir, baselinePath('sha1'));
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, '{ not valid json', 'utf8');

      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec()]));
      const outPath = join(dir, 'comment.md');

      const { status, stderr } = runCli([
        '--head', headPath,
        '--out', outPath,
        '--baselines-dir', baselinesDir,
        '--candidates', 'sha1',
      ]);

      expect(status).toBe(0);
      const md = readFileSync(outPath, 'utf8');
      expect(md).toContain('No baseline found');
      expect(stderr).toContain('sha1');
      expect(stderr).toContain('is unusable');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a structurally invalid baseline (missing required fields) is also treated as unusable', () => {
    const dir = tmp();
    try {
      const baselinesDir = join(dir, 'baselines-checkout');
      const path = join(baselinesDir, baselinePath('sha1'));
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, JSON.stringify({ harnessVersion: PERF_HARNESS_VERSION, results: [] }), 'utf8'); // no "sha"

      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec()]));
      const outPath = join(dir, 'comment.md');

      const { status, stderr } = runCli([
        '--head', headPath,
        '--out', outPath,
        '--baselines-dir', baselinesDir,
        '--candidates', 'sha1',
      ]);

      expect(status).toBe(0);
      expect(readFileSync(outPath, 'utf8')).toContain('No baseline found');
      expect(stderr).toContain('missing string "sha"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--baseline-error renders a loud banner distinct from "no baseline found", and still exits 0', () => {
    const dir = tmp();
    try {
      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec()]));
      const outPath = join(dir, 'comment.md');

      const { status } = runCli([
        '--head', headPath,
        '--out', outPath,
        '--baseline-error', 'gh api could not confirm perf-baselines: Bad credentials (HTTP 401)',
      ]);

      expect(status).toBe(0);
      const md = readFileSync(outPath, 'utf8');
      expect(md).toContain('**Baseline fetch failed:**');
      expect(md).toContain('Bad credentials (HTTP 401)');
      expect(md).toContain('No baseline found'); // still present, not replaced
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits nonzero with usage when --head is missing', () => {
    const dir = tmp();
    try {
      const outPath = join(dir, 'comment.md');
      const { status, stderr } = runCli(['--out', outPath]);
      expect(status).not.toBe(0);
      expect(stderr).toContain('--head and --out are required');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // A caller error must stay a caller error: collapsing it into the ordinary
  // no-baseline comment is the signal a never-recorded repository legitimately
  // gets, and it would be indistinguishable.
  it('exits nonzero when --baselines-dir is given without candidates, rather than reporting no baseline', () => {
    const dir = tmp();
    try {
      const headPath = join(dir, 'head.json');
      writeJson(headPath, headOutput([rec()]));
      const outPath = join(dir, 'comment.md');

      for (const args of [
        ['--baselines-dir', join(dir, 'baselines-checkout')],
        ['--baselines-dir', join(dir, 'baselines-checkout'), '--candidates', ''],
      ]) {
        const { status, stderr } = runCli(['--head', headPath, '--out', outPath, ...args]);
        expect(status).not.toBe(0);
        expect(stderr).toContain('--baselines-dir requires a non-empty --candidates');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits nonzero when --head does not point at valid harness output', () => {
    const dir = tmp();
    try {
      const headPath = join(dir, 'head.json');
      writeJson(headPath, { not: 'the right shape' });
      const outPath = join(dir, 'comment.md');

      const { status, stderr } = runCli(['--head', headPath, '--out', outPath]);
      expect(status).not.toBe(0);
      expect(stderr).toContain('expected { target, harnessVersion, results');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 0 and prints usage for --help without touching the filesystem', () => {
    const { status, stdout } = runCli(['--help']);
    expect(status).toBe(0);
    expect(stdout).toMatch(/Usage: pnpm --filter @repo\/perf exec tsx cli\/compare\.ts/);
  });
});
