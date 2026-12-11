import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('prints full and agent-only frame p95 and keeps failed steps in partial reports', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'canvas-perf-summary-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'partial.json');
  const script = fileURLToPath(
    new URL('../../scripts/summarizeCanvasPerf.mjs', import.meta.url),
  );
  writeFileSync(
    path,
    JSON.stringify({
      sceneId: 'example',
      steps: [
        {
          label: 'pan',
          summary: {
            frames: { gaps: { count: 20, p50: 15, p95: 63, max: 190 } },
            duringAgent: { frameGaps: { count: 4, p95: 181 } },
            inputPresentation: {
              duringAgent: {
                displayed: 25,
                displayedInputP95Ms: { lower: 15, upper: 22 },
                displayedInputMaxMs: { lower: 902, upper: 908 },
              },
            },
            engine: { fields: {} },
            input: {},
            latency: {},
          },
        },
        { label: 'zoom', failure: 'interrupted before capture' },
      ],
    }),
  );
  const output = execFileSync(
    process.execPath,
    [script, path, '--step', 'zoom'],
    { encoding: 'utf8' },
  );
  assert.match(output, /fullP95\s+agentP95/);
  assert.match(output, /pan\s+20\s+15\s+63\s+181\s+4\s+190/);
  assert.match(output, /zoom[^\n]+FAILED interrupted before capture/);
  assert.match(
    output,
    /input to tagged Metal presentation during agent writes/,
  );
  assert.match(output, /pan\s+25\s+15\.0-22\.0\s+902-908/);
});
