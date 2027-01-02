#!/usr/bin/env node
// Print one canvas-perf report (written by specs/editor/perf) as a table, or
// two of them side by side:
//
//   node scripts/summarizeCanvasPerf.mjs report.json
//   node scripts/summarizeCanvasPerf.mjs before.json after.json
//   node scripts/summarizeCanvasPerf.mjs report.json --step drag-all@1   (detail)
//
// A report written by the ABBA protocol (`report.protocol`, plan §6C) also gets
// the agent-vs-plain comparison, and the process exits 0 (pass), 1 (threshold
// failed) or 2 (sample or protocol invalid: verdict withheld). Statistics and
// their primary sources: ./canvasPerfStatistics.mjs.
import { readFileSync } from 'node:fs';

import {
  evaluateProtocol,
  presentationSummary,
  quantile7,
} from './canvasPerfStatistics.mjs';

const args = process.argv.slice(2);
const valueFlags = ['--step', '--reps'];
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
};
const detailStep = flag('--step');
const files = args.filter(
  (arg, index) =>
    !arg.startsWith('--') && !valueFlags.includes(args[index - 1]),
);
if (files.length === 0) {
  console.error(
    'usage: summarizeCanvasPerf.mjs <report.json> [after.json] [--step label] [--reps 2000]',
  );
  process.exit(1);
}
const reports = files.map((file) => JSON.parse(readFileSync(file, 'utf8')));

const fmt = (value) =>
  value == null ? '-' : value >= 100 ? value.toFixed(0) : value.toFixed(1);
const pad = (text, width) => String(text).padStart(width);
const range = (bounds) =>
  bounds ? `${fmt(bounds.lower)}–${fmt(bounds.upper)}` : '-';

function row(step) {
  if (!step.summary) return {};
  const { frames, engine, input } = step.summary;
  const activeGaps = step.summary.duringAgent?.frameGaps;
  const field = (name, stat) => engine.fields[name]?.[stat];
  const dispatch = Object.values(input).map((entry) => entry.dispatchMs);
  return {
    frames: frames.gaps.count,
    p50: frames.gaps.p50,
    fullP95: frames.gaps.count ? frames.gaps.p95 : undefined,
    agentP95: activeGaps?.count ? activeGaps.p95 : undefined,
    agentN: activeGaps?.count,
    max: frames.gaps.max,
    over20: frames.over20,
    over34: frames.over34,
    over100: frames.over100,
    tsP95: field('ts.totalMs', 'p95'),
    tsMax: field('ts.totalMs', 'max'),
    inputMax: dispatch.length
      ? Math.max(...dispatch.map((entry) => entry.max))
      : undefined,
    inputSum: dispatch.length
      ? dispatch.reduce((sum, entry) => sum + entry.sum, 0)
      : undefined,
    selected: step.state?.selected,
    nodes: step.state?.nodes,
    rootXY: step.state?.firstRoot
      ? `${Math.round(step.state.firstRoot.x)},${Math.round(step.state.firstRoot.y)}`
      : '-',
  };
}

const COLUMNS = [
  ['frames', 6],
  ['p50', 6],
  ['fullP95', 7],
  ['agentP95', 8],
  ['agentN', 6],
  ['max', 8],
  ['over20', 6],
  ['over34', 6],
  ['over100', 7],
  ['tsP95', 7],
  ['tsMax', 8],
  ['inputMax', 8],
  ['inputSum', 8],
  ['selected', 8],
  ['nodes', 7],
  ['rootXY', 10],
];

for (const report of reports) {
  console.log(
    `\n== ${report.sceneId} · nodes ${report.load?.nodes} · roots ${report.load?.roots} · build ${report.load?.buildMs} ms`,
  );
  console.log(
    pad('step', 22) +
      COLUMNS.map(([name, width]) => pad(name, width + 1)).join(''),
  );
  for (const step of report.steps) {
    const values = row(step);
    console.log(
      pad(step.label, 22) +
        COLUMNS.map(([name, width]) =>
          pad(
            typeof values[name] === 'number' && !Number.isInteger(values[name])
              ? fmt(values[name])
              : (values[name] ?? '-'),
            width + 1,
          ),
        ).join('') +
        (step.failure ? `  FAILED ${step.failure.slice(0, 80)}` : ''),
    );
  }
}

// Input to picture, per gesture phase: the single press / first move /
// release of a gesture is what a frame-time median hides.
const PHASES = [
  ['press', 'max'],
  ['firstMove', 'max'],
  ['moves', 'p50'],
  ['moves', 'p95'],
  ['moves', 'max'],
  ['release', 'max'],
  ['firstHover', 'max'],
  ['hover', 'p95'],
  ['wheel', 'p50'],
  ['wheel', 'p95'],
  ['key', 'max'],
];
for (const report of reports) {
  if (!report.steps.some((step) => step.summary?.latency)) continue;
  console.log(`\n-- ${report.sceneId} · input to picture (ms)`);
  console.log(
    pad('step', 22) +
      PHASES.map(([phase, stat]) => pad(`${phase}.${stat}`, 15)).join(''),
  );
  for (const step of report.steps) {
    const latency = step.summary?.latency ?? {};
    console.log(
      pad(step.label, 22) +
        PHASES.map(([phase, stat]) =>
          pad(latency[phase] ? fmt(latency[phase][stat]) : '-', 15),
        ).join(''),
    );
  }
}

// This clock-calibrated interval ends at the tagged drawable's Metal presentation.
// Keep it distinct from rAF gaps and from the time its receipt reached JavaScript.
for (const report of reports) {
  if (
    !report.steps.some((step) => step.summary?.inputPresentation?.duringAgent)
  )
    continue;
  console.log(
    `\n-- ${report.sceneId} · input to tagged Metal presentation during agent writes (ms)`,
  );
  console.log(
    pad('step', 22) +
      pad('displayed', 12) +
      pad('p95 range', 18) +
      pad('max range', 18),
  );
  for (const step of report.steps) {
    const active = step.summary?.inputPresentation?.duringAgent;
    if (active)
      console.log(
        pad(step.label, 22) +
          pad(active.displayed, 12) +
          pad(range(active.displayedInputP95Ms), 18) +
          pad(range(active.displayedInputMaxMs), 18),
      );
  }
}

// Demand counts cover the turn. Stale counts select confirmed inputs in its
// agent window and use only drawables with a presentation record.
for (const report of reports) {
  if (!report.steps.some((step) => step.summary?.inputPresentation)) continue;
  console.log(
    `\n-- ${report.sceneId} · observed stale frames per input during agent writes`,
  );
  console.log(
    pad('step', 22) +
      pad('coverage', 12) +
      pad('inputs', 8) +
      pad('p50', 8) +
      pad('p95', 8) +
      '  demand (turn)',
  );
  for (const step of report.steps) {
    const { coverage, demand, counts } = presentationSummary(
      step.summary?.inputPresentation,
    );
    console.log(
      pad(step.label, 22) +
        pad(coverage ?? 'unknown', 12) +
        pad(counts?.length ?? '-', 8) +
        pad(counts ? fmt(quantile7(counts, 0.5)) : 'n/a', 8) +
        pad(counts ? fmt(quantile7(counts, 0.95)) : 'n/a', 8) +
        '  ' +
        (Object.entries(demand)
          .map(([key, count]) => `${key}=${count}`)
          .join(' ') || 'n/a'),
    );
  }
  console.log(
    '  Ticketed counts are lower bounds. Untagged drawables have no presentation record.',
  );
}

if (detailStep) {
  for (const report of reports) {
    const step = report.steps.find((entry) => entry.label === detailStep);
    if (!step?.summary) continue;
    console.log(
      `\n-- ${report.sceneId} · ${detailStep} · engine fields (rendered frames: ${step.summary.engine.rendered})`,
    );
    const fields = Object.entries(step.summary.engine.fields)
      .filter(([name]) => name.startsWith('ts.') || /Us$|Ms$/.test(name))
      .sort((a, b) => b[1].sum - a[1].sum)
      .slice(0, 28);
    for (const [name, stat] of fields) {
      console.log(
        pad(name, 44) +
          pad(`sum ${fmt(stat.sum)}`, 16) +
          pad(`p50 ${fmt(stat.p50)}`, 14) +
          pad(`p95 ${fmt(stat.p95)}`, 14) +
          pad(`max ${fmt(stat.max)}`, 14),
      );
    }
    const work = step.summary.work;
    if (work) {
      console.log(`  work stages (dropped ${work.dropped}):`);
      for (const [name, stat] of Object.entries(work.stages)
        .sort((a, b) => b[1].max - a[1].max)
        .slice(0, 22)) {
        console.log(
          pad(name, 44) +
            pad(`n ${stat.count}`, 9) +
            pad(`sum ${fmt(stat.sum)}`, 14) +
            pad(`p95 ${fmt(stat.p95)}`, 14) +
            pad(`max ${fmt(stat.max)}`, 14),
        );
      }
      console.log('  slowest work:');
      for (const slow of work.slowest) console.log('   ', JSON.stringify(slow));
    }
    console.log('  input:', JSON.stringify(step.summary.input));
    console.log('  worst frames:');
    for (const worst of step.summary.worst) {
      console.log('   ', JSON.stringify(worst));
    }
  }
}

// ── ABBA protocol: agent presentation against the plain arm ───────────────
let exitCode = 0;
for (const report of reports) {
  if (!report.protocol) continue;
  const verdict = evaluateProtocol(report, {
    reps: Number(flag('--reps') ?? 2000),
  });
  const { protocol } = report;
  console.log(
    `\n== protocol · seed ${verdict.seed} · bootstrap ${verdict.reps} by turn · processes ${verdict.processes}` +
      ` · app ${protocol.app?.executableSha256?.slice(0, 12) ?? '-'} · ${protocol.app?.protocol ?? '-'}`,
  );
  console.log(
    pad('comparison', 18) +
      pad('arm', 7) +
      pad('turns', 7) +
      pad('inputs', 8) +
      pad('p50', 13) +
      pad('p95', 13) +
      pad('p99', 13) +
      pad('leg1 p95', 10) +
      pad('lateP95', 9) +
      pad('backlog', 9) +
      pad('obsStale95', 11) +
      pad('incons', 8) +
      pad('outst', 7),
  );
  for (const comparison of verdict.comparisons) {
    for (const [arm, summary] of Object.entries(comparison.arms)) {
      console.log(
        pad(comparison.name, 18) +
          pad(arm, 7) +
          pad(summary.turns, 7) +
          pad(summary.inputs, 8) +
          pad(range(summary.p50), 13) +
          pad(range(summary.p95), 13) +
          pad(range(summary.p99), 13) +
          pad(fmt(summary.firstOfLegP95Upper), 10) +
          pad(fmt(summary.writeLatenessP95), 9) +
          pad(summary.backlogMax ?? '-', 9) +
          pad(summary.stale ? fmt(summary.stale.p95) : 'n/a', 11) +
          pad(summary.inconsistent, 8) +
          pad(summary.outstanding, 7),
      );
    }
    const { lower, upper } = comparison.delta;
    console.log(
      pad('', 18) +
        `  Δp95 lower-bound ${fmt(lower.estimate)} [${fmt(lower.lower)}, ${fmt(lower.upper)}]` +
        ` · upper-bound ${fmt(upper.estimate)} [${fmt(upper.lower)}, ${fmt(upper.upper)}] · A/A |Δp95| ${fmt(comparison.aa)}` +
        (comparison.m2Available
          ? ''
          : ' · M2 gate unavailable (requires complete drawable coverage and calibrated inputs)'),
    );
  }
  for (const reason of verdict.invalid) console.log(`  INVALID ${reason}`);
  for (const reason of verdict.failed) console.log(`  FAIL ${reason}`);
  console.log(
    `  verdict: ${verdict.exitCode === 0 ? 'pass' : verdict.exitCode === 1 ? 'threshold failed' : 'withheld (invalid sample)'}` +
      (verdict.comparisons.some((comparison) => !comparison.m2Available)
        ? ' (M2 gate withheld)'
        : '') +
      '; thresholds await owner approval',
  );
  exitCode = Math.max(exitCode, verdict.exitCode);
}
process.exitCode = exitCode;
