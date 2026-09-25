import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const workspaceRoot = resolve(process.cwd(), '../..');

describe('analyze-deep-profile CLI', () => {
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
