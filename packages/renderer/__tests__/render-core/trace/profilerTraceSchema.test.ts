import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  decodeTraceFixture,
  TRACE_V2_ROUND_TRIP_EXPECTED,
  TRACE_V2_ROUND_TRIP_FIXTURE,
} from '../../../src/render-core/trace/generated/profilerTraceV2';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

function runGenerator(args: readonly string[]) {
  const result = spawnSync(
    'pnpm',
    ['exec', 'tsx', 'scripts/generate-profiler-trace.ts', ...args],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  return { status: result.status, stderr: result.stderr };
}

describe('profiler trace v2 schema', () => {
  it('keeps generated outputs current and decodes the complete fixture', () => {
    expect(runGenerator(['--check'])).toEqual({ status: 0, stderr: '' });

    expect(decodeTraceFixture(TRACE_V2_ROUND_TRIP_FIXTURE)).toEqual(
      TRACE_V2_ROUND_TRIP_EXPECTED,
    );
  });
});
