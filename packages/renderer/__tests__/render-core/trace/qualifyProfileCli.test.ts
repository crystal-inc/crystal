import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceRoot = resolve(process.cwd(), '../..');
const fixtures = resolve(process.cwd(), '__tests__/render-core/trace/fixtures');
const qualifiedFixture = resolve(fixtures, 'qualified-session.ndjson');
const debugFixture = resolve(fixtures, 'disqualified-debug-session.ndjson');
const interruptedFixture = resolve(fixtures, 'interrupted-session.ndjson');
// Every case starts a fresh TypeScript CLI process. Focused runs finish well
// below Vitest's default, but the package-wide gate compiles and typechecks many
// workers at once; keep the behavioral assertions strict without treating that
// repeatable startup contention as a product failure.
const QUALIFIER_TEST_TIMEOUT_MS = 15_000;

function runQualifier(...args: readonly string[]) {
  return spawnSync('pnpm', ['--silent', 'profiler:qualify', '--', ...args], {
    cwd: workspaceRoot,
    encoding: 'utf8',
  });
}

function expectExitStatus(
  result: ReturnType<typeof runQualifier>,
  status: number,
): void {
  const diagnostic = result.error?.message ?? result.stderr;
  expect(result.status, diagnostic).toBe(status);
}

function jsonOutput(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function editQualified(
  edit: (records: Array<Record<string, unknown>>) => void,
): string {
  const records = readFileSync(qualifiedFixture, 'utf8')
    .trimEnd()
    .split('\n')
    .map((record) => JSON.parse(record) as Record<string, unknown>);
  edit(records);
  return records.map((record) => JSON.stringify(record)).join('\n') + '\n';
}

function runQualifierInput(input: string) {
  const directory = mkdtempSync(join(tmpdir(), 'qualify-profile-cli-'));
  try {
    const path = join(directory, 'capture.ndjson');
    writeFileSync(path, input);
    return runQualifier(path);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const zeroUnreportedLosses = {
  'ts-pending-queue': 0,
  'native-recorder': 0,
  'native-runtime': 0,
  'causal-overflow': 0,
  'session-writer': 0,
};

const qualifiedReport = {
  formatVersion: 1,
  qualification: {
    status: 'qualified',
    absoluteLatencyEligible: true,
    reasons: [],
    environment: {
      buildMode: 'production',
      platform: 'native',
      os: 'macos',
      cpuClass: 'apple-silicon',
      gpuAdapter: 'Apple M3 Max',
      rendererBackend: 'metal',
      viewportDeviceWidth: 2880,
      viewportDeviceHeight: 1800,
      devicePixelRatio: 2,
      observedRefreshIntervalMs: 16.667,
      profilerMode: 'light',
      synchronizationSupported: true,
    },
    unavailableProbeCount: 0,
    unavailableProbes: [],
  },
  integrity: {
    passed: true,
    recordCount: 3,
    analysisRecordCount: 3,
    unexplainedBrokenReferences: 0,
    interiorSequenceGaps: 0,
    provenPrefixGaps: 0,
    malformedRecords: 0,
    interruptedRecords: 0,
    otherStructuralIssues: 0,
    unreportedLossesBySource: zeroUnreportedLosses,
    failedGates: [],
  },
};

const debugReport = {
  formatVersion: 1,
  qualification: {
    status: 'disqualified',
    absoluteLatencyEligible: false,
    reasons: [
      {
        code: 'build.debug-mode',
        severity: 'disqualified',
        message: 'Build mode development is not eligible for absolute latency.',
        evidenceLines: [2],
      },
      {
        code: 'probe.unsupported',
        severity: 'incomplete',
        message: 'An optional probe is explicitly unsupported.',
        evidenceLines: [2],
      },
    ],
    environment: {
      buildMode: 'development',
      platform: 'native',
      os: 'macos',
      cpuClass: 'apple-silicon',
      gpuAdapter: 'Apple M3 Max',
      rendererBackend: 'metal',
      viewportDeviceWidth: 1440,
      viewportDeviceHeight: 900,
      devicePixelRatio: 2,
      observedRefreshIntervalMs: 16.667,
      profilerMode: 'light',
      synchronizationSupported: true,
    },
    unavailableProbeCount: 2,
    unavailableProbes: [
      {
        name: 'gpu-timestamps',
        probeId: 3,
        state: 'unsupported',
        trusted: false,
        enabled: false,
        requiredForAbsoluteLatency: false,
      },
      {
        name: 'pixel-verification',
        probeId: 6,
        state: 'unsupported',
        trusted: false,
        enabled: false,
        requiredForAbsoluteLatency: false,
      },
    ],
  },
  integrity: {
    passed: true,
    recordCount: 3,
    analysisRecordCount: 3,
    unexplainedBrokenReferences: 0,
    interiorSequenceGaps: 0,
    provenPrefixGaps: 0,
    malformedRecords: 0,
    interruptedRecords: 0,
    otherStructuralIssues: 0,
    unreportedLossesBySource: zeroUnreportedLosses,
    failedGates: [],
  },
};

const interruptedReport = {
  formatVersion: 1,
  qualification: {
    status: 'disqualified',
    absoluteLatencyEligible: false,
    reasons: [
      {
        code: 'trace.corrupt',
        severity: 'disqualified',
        message:
          'The trace contains malformed, conflicting, or interrupted evidence.',
        evidenceLines: [6, 7],
      },
      {
        code: 'trace.incomplete',
        severity: 'incomplete',
        message: 'The trace contains missing or unresolved evidence.',
        evidenceLines: [1, 2, 4],
      },
      {
        code: 'loss.recorded',
        severity: 'incomplete',
        message: 'The capture records evidence loss in at least one source.',
        evidenceLines: [5],
      },
      {
        code: 'loss.unreported',
        severity: 'incomplete',
        message:
          'A loss source could not report every lost record before session stop.',
        evidenceLines: [5],
      },
    ],
    environment: qualifiedReport.qualification.environment,
    unavailableProbeCount: 0,
    unavailableProbes: [],
  },
  integrity: {
    passed: false,
    recordCount: 5,
    analysisRecordCount: 5,
    unexplainedBrokenReferences: 1,
    interiorSequenceGaps: 1,
    provenPrefixGaps: 1,
    malformedRecords: 1,
    interruptedRecords: 1,
    otherStructuralIssues: 0,
    unreportedLossesBySource: {
      'ts-pending-queue': 1,
      'native-recorder': 0,
      'native-runtime': 2,
      'causal-overflow': 1,
      'session-writer': 6,
    },
    failedGates: [
      'complete-records',
      'causal-references',
      'producer-sequences',
      'unreported-loss',
    ],
  },
};

describe('profiler:qualify', { timeout: QUALIFIER_TEST_TIMEOUT_MS }, () => {
  it('prints the exact qualified-session report with exit 0', () => {
    const result = runQualifier(qualifiedFixture);

    expectExitStatus(result, 0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(jsonOutput(qualifiedReport));
  });

  it('returns byte-identical JSON for identical input', () => {
    const first = runQualifier(qualifiedFixture);
    const second = runQualifier(qualifiedFixture);

    expectExitStatus(first, 0);
    expect(first.stderr).toBe('');
    expectExitStatus(second, 0);
    expect(second.stderr).toBe('');
    expect(second.stdout).toBe(first.stdout);
  });

  it('reports structurally valid debug evidence without rejecting it', () => {
    const result = runQualifier(debugFixture);

    expectExitStatus(result, 0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(jsonOutput(debugReport));
  });

  it('rejects debug evidence only when absolute qualification is required', () => {
    const result = runQualifier(debugFixture, '--require-absolute');

    expectExitStatus(result, 2);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(jsonOutput(debugReport));
  });

  it('rejects interrupted structural evidence with exact integrity counts', () => {
    expect(readFileSync(interruptedFixture).at(-1)).not.toBe(0x0a);

    const result = runQualifier(interruptedFixture);

    expectExitStatus(result, 2);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(jsonOutput(interruptedReport));
  });

  it('rejects a complete capture with unreported loss', () => {
    const input = editQualified((records) => {
      (records[2]!.losses as Array<Record<string, unknown>>)[0]!.count = 1;
    });
    const result = runQualifierInput(input);
    const report = JSON.parse(result.stdout) as { integrity: unknown };

    expectExitStatus(result, 2);
    expect(result.stderr).toBe('');
    expect(report.integrity).toEqual({
      ...qualifiedReport.integrity,
      passed: false,
      unreportedLossesBySource: {
        ...zeroUnreportedLosses,
        'ts-pending-queue': 1,
      },
      failedGates: ['unreported-loss'],
    });
  });

  it('uses exit 64 and deterministic JSON for usage errors', () => {
    const result = runQualifier();

    expectExitStatus(result, 64);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      jsonOutput({
        error: {
          code: 'usage',
          message:
            'Usage: pnpm --silent profiler:qualify -- <file> [--require-absolute]',
        },
      }),
    );
  });

  it('uses exit 66 without leaking platform I/O details', () => {
    const result = runQualifier('/definitely/missing/profile.ndjson');

    expectExitStatus(result, 66);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      jsonOutput({
        error: {
          code: 'input-unreadable',
          message: 'Could not read trace input.',
        },
      }),
    );
  });
});
