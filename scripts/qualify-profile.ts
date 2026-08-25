import { readFileSync } from 'node:fs';
import {
  qualifyCapture,
  parseProfileTrace,
  TRACE_PROBES,
  type ProbeQualification,
} from '../packages/renderer/src/render-core/trace';

const commandArguments = process.argv.slice(2);
if (commandArguments[0] === '--') commandArguments.shift();
const requireAbsoluteIndex = commandArguments.indexOf('--require-absolute');
const requireAbsolute = requireAbsoluteIndex !== -1;
if (requireAbsolute) commandArguments.splice(requireAbsoluteIndex, 1);
if (
  commandArguments.length !== 1 ||
  commandArguments[0]?.startsWith('--') ||
  commandArguments.includes('--require-absolute')
) {
  fail(
    64,
    'usage',
    'Usage: pnpm --silent profiler:qualify -- <file> [--require-absolute]',
  );
}

let input: Buffer;
try {
  input = readFileSync(commandArguments[0]!);
} catch {
  fail(66, 'input-unreadable', 'Could not read trace input.');
}

const parsed = parseProfileTrace(input!);
const qualification = qualifyCapture(parsed);

const unavailableProbes = Object.entries(TRACE_PROBES).flatMap(
  ([name, probeId]) => {
    const probe = qualification.probes.get(probeId);
    return probe === undefined || (probe.state === 'supported' && probe.enabled)
      ? []
      : [{ name, ...probeReport(probe) }];
  },
);

const report = {
  formatVersion: 1,
  qualification: {
    status: qualification.status,
    absoluteLatencyEligible: qualification.absoluteLatencyEligible,
    reasons: qualification.reasons,
    environment: qualification.environment,
    unavailableProbeCount: unavailableProbes.length,
    unavailableProbes,
  },
  integrity: qualification.structuralGate,
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (
  !qualification.structuralGate.passed ||
  (requireAbsolute && !qualification.absoluteLatencyEligible)
) {
  process.exitCode = 2;
}

function probeReport(probe: ProbeQualification) {
  return {
    probeId: probe.probeId,
    state: probe.state,
    trusted: probe.trusted,
    enabled: probe.enabled,
    requiredForAbsoluteLatency: probe.requiredForAbsoluteLatency,
  };
}

function fail(status: number, code: string, message: string): never {
  process.stderr.write(
    `${JSON.stringify({ error: { code, message } }, null, 2)}\n`,
  );
  process.exit(status);
}
