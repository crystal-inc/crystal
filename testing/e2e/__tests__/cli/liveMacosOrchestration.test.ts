import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  requireE2EArtifact,
  type ChildCommand,
  type E2EOrchestrationPlan,
} from '../../cli/commands.ts';
import {
  createProcessExecutor,
  runE2EProcessPlan,
} from '../../cli/processRunner.ts';
import { e2eRoot } from '../../config/createWdioConfig.ts';
import {
  EMBEDDED_SESSION_MARKER_CONTENT,
  EMBEDDED_SESSION_MARKER_ENV,
} from '../fixtures/live/sessionMarker.ts';

const liveEnabled = process.env.CRYSTAL_LIVE_MACOS_E2E === '1';
const wdioCli = resolve(e2eRoot, 'node_modules/@wdio/cli/bin/wdio.js');

function liveRunner(
  profileId: 'macos-embedded' | 'macos-mac2',
  configName: 'wdioEmbedded.ts' | 'wdioMac2.ts',
): ChildCommand {
  return {
    label: `Live ${profileId}`,
    executable: process.execPath,
    args: [
      wdioCli,
      'run',
      resolve(e2eRoot, '__tests__/fixtures/live', configName),
    ],
    cwd: e2eRoot,
  };
}

test(
  'a real Embedded failure does not suppress a passing Mac2 session',
  { skip: liveEnabled ? false : 'set CRYSTAL_LIVE_MACOS_E2E=1 to opt in' },
  async () => {
    const markerRoot = mkdtempSync(
      resolve(tmpdir(), 'crystal-live-macos-orchestration-'),
    );
    const markerPath = resolve(markerRoot, 'embedded-session-started');
    const previousMarkerPath = process.env[EMBEDDED_SESSION_MARKER_ENV];
    process.env[EMBEDDED_SESSION_MARKER_ENV] = markerPath;

    try {
      requireE2EArtifact('macos');
      const embedded = liveRunner('macos-embedded', 'wdioEmbedded.ts');
      const mac2 = liveRunner('macos-mac2', 'wdioMac2.ts');
      const plan: E2EOrchestrationPlan = {
        runners: [embedded, mac2],
        profiles: [
          { profileId: 'macos-embedded', command: embedded },
          { profileId: 'macos-mac2', command: mac2 },
        ],
      };

      const result = await runE2EProcessPlan(plan, {
        executor: createProcessExecutor(),
      });

      assert.equal(result.exitCode, 1);
      assert.deepEqual(
        result.profiles.map(({ profileId, status }) => ({
          profileId,
          status,
        })),
        [
          { profileId: 'macos-embedded', status: 'failed' },
          { profileId: 'macos-mac2', status: 'passed' },
        ],
      );
      assert.equal(
        readFileSync(markerPath, 'utf8'),
        EMBEDDED_SESSION_MARKER_CONTENT,
      );
    } finally {
      if (previousMarkerPath === undefined) {
        delete process.env[EMBEDDED_SESSION_MARKER_ENV];
      } else {
        process.env[EMBEDDED_SESSION_MARKER_ENV] = previousMarkerPath;
      }
      rmSync(markerRoot, { recursive: true, force: true });
    }
  },
);
