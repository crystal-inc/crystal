import { readFileSync } from 'node:fs';
import {
  qualifyCapture,
  parseProfileTrace,
  TRACE_LOSS_SOURCES,
  TRACE_PROBES,
  type ProbeQualification,
  type ProfileTraceParseIssue,
  type QualifiedLossSource,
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
    'Usage: pnpm profiler:qualify -- <file> [--require-absolute]',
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

const brokenReferences = countIssues(parsed.issues, 'broken-cause-ref');
const provenPrefixGaps = parsed.issues.filter(
  (issue) =>
    issue.kind === 'sequence-gap' && issue.sequenceGapKind === 'proven-prefix',
).length;
const interiorSequenceGaps = parsed.issues.filter(
  (issue) =>
    issue.kind === 'sequence-gap' && issue.sequenceGapKind === 'interior',
).length;
const unclassifiedSequenceGaps =
  countIssues(parsed.issues, 'sequence-gap') -
  provenPrefixGaps -
  interiorSequenceGaps;
const malformedRecords = parsed.issues.filter((issue) =>
  ['malformed-line', 'invalid-record-shape', 'oversized-line'].includes(
    issue.kind,
  ),
).length;
const interruptedRecords = countIssues(parsed.issues, 'interrupted-session');
const countedIssueKinds = new Set<ProfileTraceParseIssue['kind']>([
  'broken-cause-ref',
  'sequence-gap',
  'malformed-line',
  'invalid-record-shape',
  'oversized-line',
  'interrupted-session',
]);
const otherStructuralIssues =
  parsed.issues.filter((issue) => !countedIssueKinds.has(issue.kind)).length +
  unclassifiedSequenceGaps;
const lossesBySource = new Map(
  qualification.losses.map((loss) => [loss.source, loss]),
);
const unreportedLossesBySource = Object.fromEntries(
  Object.keys(TRACE_LOSS_SOURCES).map((source) => [
    source,
    lossesBySource.get(source as QualifiedLossSource['source'])?.unreported ??
      null,
  ]),
);
const failedGates = [
  ...(malformedRecords + interruptedRecords > 0 ? ['complete-records'] : []),
  ...(brokenReferences > 0 ? ['causal-references'] : []),
  ...(provenPrefixGaps + interiorSequenceGaps + otherStructuralIssues > 0
    ? ['producer-sequences-and-compatibility']
    : []),
  ...(Object.values(unreportedLossesBySource).some((value) => value === null)
    ? ['loss-inventory']
    : []),
  ...(Object.values(unreportedLossesBySource).some(
    (value) => value !== null && value > 0,
  )
    ? ['unreported-loss']
    : []),
];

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
  integrity: {
    passed: failedGates.length === 0,
    recordCount: parsed.records.length,
    analysisRecordCount: parsed.analysisRecords.length,
    unexplainedBrokenReferences: brokenReferences,
    interiorSequenceGaps,
    provenPrefixGaps,
    malformedRecords,
    interruptedRecords,
    otherStructuralIssues,
    unreportedLossesBySource,
    failedGates,
  },
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (
  failedGates.length > 0 ||
  (requireAbsolute && !qualification.absoluteLatencyEligible)
) {
  process.exitCode = 2;
}

function countIssues(
  issues: readonly ProfileTraceParseIssue[],
  kind: ProfileTraceParseIssue['kind'],
): number {
  return issues.filter((issue) => issue.kind === kind).length;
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
