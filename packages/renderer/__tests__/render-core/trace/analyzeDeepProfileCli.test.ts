import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceRoot = resolve(process.cwd(), '../..');

describe('analyze-deep-profile CLI', () => {
  it('prints a ranked summary that separates native work from queue delay', () => {
    const directory = mkdtempSync(join(tmpdir(), 'deep-profile-summary-'));
    try {
      const path = join(directory, 'capture.ndjson');
      const schema = join(directory, 'schema.json');
      writeFileSync(
        schema,
        JSON.stringify({
          diagnosticMetrics: {
            'rust.render.diagnostics': [
              { id: 1, name: 'function.delta_model.calls', unit: 'count' },
              { id: 2, name: 'function.delta_model.inclusive_us', unit: 'us' },
              { id: 3, name: 'function.delta_model.self_us', unit: 'us' },
              { id: 4, name: 'function.delta_model.max_us', unit: 'us' },
              { id: 5, name: 'delta_apply_us', unit: 'us' },
            ],
          },
        }),
      );
      const records = [
        {
          kind: 'canvas-event',
          sessionId: 'summary',
          producerId: 2,
          nativeFrameId: 1,
          siteId: 19,
          count: 1,
          sampleTotal: 5,
          samples: [
            { subjectId: 1, score: 100 },
            { subjectId: 2, score: 9000 },
            { subjectId: 3, score: 7000 },
            { subjectId: 4, score: 2000 },
            { subjectId: 5, score: 10_000 },
          ],
        },
        {
          kind: 'canvas-event',
          sessionId: 'summary',
          producerId: 1,
          siteId: 18,
          payload: {
            kind: 'metrics',
            facts: [
              [1, 2],
              [2, 40],
              [3, 5],
              [4, 80],
              [5, 120],
              [6, 12],
              [7, 3],
              [8, 7],
              [9, 1],
              [10, 1],
            ].map(([metricId, value]) => ({
              kind: 'number',
              metricId,
              value,
            })),
          },
        },
      ];
      writeFileSync(
        path,
        `${records.map((record) => JSON.stringify(record)).join('\n')}\n`,
      );

      const result = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'scripts/analyze-deep-profile.ts',
          path,
          '--schema',
          schema,
          '--summary',
          '--limit',
          '1',
        ],
        { cwd: workspaceRoot, encoding: 'utf8' },
      );

      expect(result.status, result.stderr).toBe(0);
      const summary = JSON.parse(result.stdout);
      expect(summary.functions).toEqual([
        expect.objectContaining({
          name: 'delta_model',
          selfUs: expect.objectContaining({ p95: 7000 }),
        }),
      ]);
      expect(summary.phases).toEqual([
        expect.objectContaining({ name: 'delta_apply_us' }),
      ]);
      expect(summary.frameCommitQueue).toMatchObject({
        events: 1,
        serviceMs: { p95: 80 },
        totalAgeMs: { p95: 120 },
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('can analyze an archived capture with its original metric catalog', () => {
    const directory = mkdtempSync(join(tmpdir(), 'deep-profile-schema-'));
    try {
      const path = join(directory, 'capture.ndjson');
      const schema = join(directory, 'schema.json');
      writeFileSync(
        schema,
        JSON.stringify({
          diagnosticMetrics: {
            'rust.render.diagnostics': [
              { id: 1, name: 'old.metric', unit: 'us' },
            ],
          },
        }),
      );
      writeFileSync(
        path,
        JSON.stringify({
          v: 2,
          kind: 'canvas-event',
          sessionId: 'old',
          producerId: 2,
          producerSeq: 1,
          nativeFrameId: 1,
          siteId: 19,
          count: 1,
          sampleTotal: 1,
          samples: [{ subjectId: 1, score: 123 }],
        }) + '\n',
      );
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'scripts/analyze-deep-profile.ts',
          path,
          '--schema',
          schema,
        ],
        { cwd: workspaceRoot, encoding: 'utf8' },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout).frames[0].metrics['old.metric']).toBe(
        123,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('prints a bounded JSON report and exits nonzero for incomplete native frames', () => {
    const directory = mkdtempSync(join(tmpdir(), 'deep-profile-cli-'));
    try {
      const path = join(directory, 'capture.ndjson');
      writeFileSync(
        path,
        `${JSON.stringify({
          v: 2,
          kind: 'canvas-event',
          sessionId: 'capture',
          producerId: 2,
          producerSeq: 1,
          nativeFrameId: 1,
          siteId: 19,
          count: 1,
          sampleTotal: 114,
          samples: [{ subjectId: 1, score: 1 }],
        })}\n`,
      );

      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', 'scripts/analyze-deep-profile.ts', path],
        { cwd: workspaceRoot, encoding: 'utf8' },
      );
      expect(result.status, result.stderr).toBe(2);
      const report = JSON.parse(result.stdout) as {
        incompleteFrameCount: number;
        frames: Array<{ complete: boolean }>;
      };
      expect(report.incompleteFrameCount).toBe(1);
      expect(report.frames[0]?.complete).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
