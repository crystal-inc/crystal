import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runAll } from '../../src/cli/runAll';

const CWD = resolve(import.meta.dirname, '../..');

/**
 * Spawns the REAL CLI as a subprocess — the only way to prove `cli/main.ts` itself (argv ->
 * exit code -> stdout/stderr shape) works, not just the pure pieces it's built from. Uses
 * `spawnSync`, not `execFileSync`: the latter discards stderr on a successful run and only
 * populates it on the thrown-error object for a nonzero exit, so a stderr assertion on a
 * successful run would silently fail for the wrong reason. `spawnSync` returns
 * `{ stdout, stderr, status }` uniformly either way.
 */
function runCli(args: string[]): {
  status: number;
  stdout: string;
  stderr: string;
} {
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      './cli/rawSvgLoader.mjs',
      'cli/main.ts',
      ...args,
    ],
    {
      cwd: CWD,
      encoding: 'utf8',
    },
  );
  return {
    status: result.status ?? 1,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

describe('cli', () => {
  it('prints only parseable stdout with the same counters as the in-process runner', async () => {
    const { status, stdout } = runCli([
      '--script',
      'hover',
      '--scene',
      'mixed-1506',
    ]);
    expect(status).toBe(0);
    const fromCli = JSON.parse(stdout);
    expect(fromCli.target).toBe('node-headless');
    expect(typeof fromCli.harnessVersion).toBe('number');
    expect(Array.isArray(fromCli.results)).toBe(true);
    expect(fromCli.results.length).toBeGreaterThan(0);
    expect(
      fromCli.results.every(
        (record: { scene: string }) => record.scene === 'mixed-1506',
      ),
    ).toBe(true);
    expect(fromCli.timing).toBeUndefined();

    const inProcess = await runAll({
      scriptIds: ['hover'],
      sceneIds: ['mixed-1506'],
    });
    expect(fromCli.results).toEqual(inProcess.results);
  }, 60_000);

  it('writes repeated counters and timing to --json and reports the path on stderr', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perf-cli-json-'));
    try {
      const outPath = join(dir, 'out.json');
      const { status, stdout, stderr } = runCli([
        '--script',
        'hover',
        '--scene',
        'mixed-1506',
        '--repeat',
        '2',
        '--json',
        outPath,
      ]);
      expect(status).toBe(0);
      expect(stdout).toBe('');
      expect(stderr).toContain(`[perf] wrote results to ${outPath}`);
      const written = JSON.parse(readFileSync(outPath, 'utf8'));
      expect(written.target).toBe('node-headless');
      expect(Array.isArray(written.results)).toBe(true);
      expect(written.results.length).toBeGreaterThan(0);
      expect(written.timing).toHaveLength(1);
      expect(written.timing[0]).toMatchObject({
        script: 'hover',
        scene: 'mixed-1506',
        iterations: 2,
      });
      expect(written.timing[0].totalMs).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits nonzero with a legible error and no stdout JSON for an unknown script', () => {
    const { status, stdout, stderr } = runCli([
      '--script',
      'not-a-real-script',
    ]);
    expect(status).not.toBe(0);
    expect(stdout).toBe('');
    expect(stderr).toMatch(/no script "not-a-real-script\.json"/);
  });

  it('exits 0 and prints usage for --help, without running anything', () => {
    const { status, stdout } = runCli(['--help']);
    expect(status).toBe(0);
    expect(stdout).toMatch(/Usage: pnpm perf/);
  });
});
