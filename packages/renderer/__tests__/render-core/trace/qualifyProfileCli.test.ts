import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceRoot = resolve(process.cwd(), '../..');
const fixtures = resolve(process.cwd(), '__tests__/render-core/trace/fixtures');
const qualifiedFixture = resolve(fixtures, 'qualified-session.ndjson');
const debugFixture = resolve(fixtures, 'disqualified-debug-session.ndjson');
const interruptedFixture = resolve(fixtures, 'interrupted-session.ndjson');

function runQualifier(...args: readonly string[]) {
  return spawnSync('pnpm', ['--silent', 'profiler:qualify', '--', ...args], {
    cwd: workspaceRoot,
    encoding: 'utf8',
  });
}

function jsonOutput(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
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
      buildIdentity: 'crystal-2026.08.25',
      gitIdentity: '0123456789abcdef0123456789abcdef01234567',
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
      buildIdentity: 'crystal-debug',
      gitIdentity: '0123456789abcdef0123456789abcdef01234567',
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
      'producer-sequences-and-compatibility',
      'unreported-loss',
    ],
  },
};

describe('profiler:qualify', () => {
  it('prints the exact qualified-session report with exit 0', () => {
    const result = runQualifier(qualifiedFixture);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(jsonOutput(qualifiedReport));
  });

  it('returns byte-identical JSON for identical input', () => {
    const first = runQualifier(qualifiedFixture);
    const second = runQualifier(qualifiedFixture);

    expect(second.stdout).toBe(first.stdout);
  });

  it('reports structurally valid debug evidence without rejecting it', () => {
    const result = runQualifier(debugFixture);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(jsonOutput(debugReport));
  });

  it('rejects debug evidence only when absolute qualification is required', () => {
    const result = runQualifier(debugFixture, '--require-absolute');

    expect(result.status).toBe(2);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(jsonOutput(debugReport));
  });

  it('rejects interrupted structural evidence with exact integrity counts', () => {
    expect(readFileSync(interruptedFixture).at(-1)).not.toBe(0x0a);

    const result = runQualifier(interruptedFixture);

    expect(result.status).toBe(2);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(jsonOutput(interruptedReport));
  });

  it('uses exit 64 and deterministic JSON for usage errors', () => {
    const result = runQualifier();

    expect(result.status).toBe(64);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      jsonOutput({
        error: {
          code: 'usage',
          message:
            'Usage: pnpm profiler:qualify -- <file> [--require-absolute]',
        },
      }),
    );
  });

  it('uses exit 66 without leaking platform I/O details', () => {
    const result = runQualifier('/definitely/missing/profile.ndjson');

    expect(result.status).toBe(66);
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
