#!/usr/bin/env node
// Print one canvas-perf report (written by specs/editor/perf) as a table, or
// two of them side by side:
//
//   node scripts/summarizeCanvasPerf.mjs report.json
//   node scripts/summarizeCanvasPerf.mjs before.json after.json
//   node scripts/summarizeCanvasPerf.mjs report.json --step drag-all@1   (detail)
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const stepFlag = args.indexOf('--step');
const detailStep = stepFlag >= 0 ? args[stepFlag + 1] : null;
const files = args.filter(
  (arg, index) =>
    !arg.startsWith('--') && (stepFlag < 0 || index !== stepFlag + 1),
);
if (files.length === 0) {
  console.error('usage: summarizeCanvasPerf.mjs <report.json> [after.json] [--step label]');
  process.exit(1);
}
const reports = files.map((file) => JSON.parse(readFileSync(file, 'utf8')));

const fmt = (value) =>
  value === undefined ? '-' : value >= 100 ? value.toFixed(0) : value.toFixed(1);
const pad = (text, width) => String(text).padStart(width);

function row(step) {
  const { frames, engine, input } = step.summary;
  const field = (name, stat) => engine.fields[name]?.[stat];
  const dispatch = Object.values(input).map((entry) => entry.dispatchMs);
  return {
    frames: frames.gaps.count,
    p50: frames.gaps.p50,
    p95: frames.gaps.p95,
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
    selected: step.state.selected,
    nodes: step.state.nodes,
    rootXY: step.state.firstRoot
      ? `${Math.round(step.state.firstRoot.x)},${Math.round(step.state.firstRoot.y)}`
      : '-',
  };
}

const COLUMNS = [
  ['frames', 6],
  ['p50', 6],
  ['p95', 7],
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
    pad('step', 22) + COLUMNS.map(([name, width]) => pad(name, width + 1)).join(''),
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
  if (!report.steps.some((step) => step.summary.latency)) continue;
  console.log(`\n-- ${report.sceneId} · input to picture (ms)`);
  console.log(
    pad('step', 22) +
      PHASES.map(([phase, stat]) => pad(`${phase}.${stat}`, 15)).join(''),
  );
  for (const step of report.steps) {
    const latency = step.summary.latency ?? {};
    console.log(
      pad(step.label, 22) +
        PHASES.map(([phase, stat]) =>
          pad(latency[phase] ? fmt(latency[phase][stat]) : '-', 15),
        ).join(''),
    );
  }
}

if (detailStep) {
  for (const report of reports) {
    const step = report.steps.find((entry) => entry.label === detailStep);
    if (!step) continue;
    console.log(`\n-- ${report.sceneId} · ${detailStep} · engine fields (rendered frames: ${step.summary.engine.rendered})`);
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
