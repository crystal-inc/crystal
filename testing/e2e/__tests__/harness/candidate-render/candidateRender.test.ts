import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';

import {
  CANDIDATE_RENDER_CONTROL_NAMES,
  CANDIDATE_RENDER_STATUS_NAME,
  createCandidateRenderHarness,
} from '../../../harness/candidate-render/candidateRender.ts';
import { WEB_TARGET } from '../../../harness/core/runtime/target.ts';

describe('frontier render accessible transport', () => {
  it('uses fixed scenario controls and rejects duplicate status/control/chunk elements', async () => {
    assert.deepEqual(CANDIDATE_RENDER_CONTROL_NAMES, {
      'capability-corpus': 'Render candidate capability corpus',
      'missing-font-readiness': 'Render candidate missing-font readiness',
    });
    assert.equal(CANDIDATE_RENDER_STATUS_NAME, 'Candidate render status');

    const harness = createCandidateRenderHarness(WEB_TARGET, {
      clickControl: async () => undefined,
      findByAccessibleName: async (name) =>
        name === CANDIDATE_RENDER_STATUS_NAME ? [{}, {}] : [{}],
      readAccessibleValue: async () => '',
    });
    await assert.rejects(
      harness.run('capability-corpus'),
      /exactly one accessible.*Candidate render status.*found 2/i,
    );
  });

  it('reads exactly the declared dense chunk range and probes the first forbidden index', async () => {
    const readNames: string[] = [];
    const status = JSON.stringify({
      schemaVersion: 1,
      state: 'succeeded',
      runId: 9,
      scenario: 'capability-corpus',
      artifact: {
        artifactKind: 'root',
        artifactId: 'canonical-root:0000',
        rootId: 'frontier-render-capability-root',
        sourceSnapshotHash: `sha256:${'a'.repeat(64)}`,
        rootIds: ['frontier-render-capability-root'],
        sha256: `sha256:${createHash('sha256').update(Buffer.of(0x7f)).digest('hex')}`,
        width: 1,
        height: 1,
        renderer: {
          rendererId: 'render-core',
          buildId: `sha256:${'c'.repeat(64)}`,
          backend: 'wasm-skia',
          colorProfile: 'srgb',
        },
        byteLength: 1,
        chunkCount: 1,
      },
    });
    const elements = new Map<string, readonly object[]>([
      ['Render candidate capability corpus', [{}]],
      ['Candidate render status', [{}]],
      ['Candidate render PNG run 9 chunk 0', [{}]],
      ['Candidate render PNG run 9 chunk 1', []],
    ]);
    let statusReads = 0;
    const harness = createCandidateRenderHarness(WEB_TARGET, {
      clickControl: async () => undefined,
      findByAccessibleName: async (name) => {
        readNames.push(name);
        return elements.get(name) ?? [];
      },
      readAccessibleValue: async (_element, name) => {
        if (name === 'Candidate render status') {
          statusReads += 1;
          return statusReads === 1
            ? JSON.stringify({ schemaVersion: 1, state: 'idle', runId: 0 })
            : status;
        }
        return Buffer.of(0x7f).toString('base64');
      },
    });

    const result = await harness.run('capability-corpus');
    assert.deepEqual(result.pngBytes, Buffer.of(0x7f));
    assert.deepEqual(readNames.slice(-2), [
      'Candidate render PNG run 9 chunk 0',
      'Candidate render PNG run 9 chunk 1',
    ]);
  });

  it('rejects a manifest digest that does not match the locally reassembled bytes', async () => {
    let statusReads = 0;
    const harness = createCandidateRenderHarness(WEB_TARGET, {
      clickControl: async () => undefined,
      findByAccessibleName: async (name) =>
        name === 'Candidate render PNG run 9 chunk 1' ? [] : [{}],
      readAccessibleValue: async (_element, name) => {
        if (name !== 'Candidate render status') {
          return Buffer.of(0x7f).toString('base64');
        }
        statusReads += 1;
        if (statusReads === 1) {
          return JSON.stringify({ schemaVersion: 1, state: 'idle', runId: 0 });
        }
        return JSON.stringify({
          schemaVersion: 1,
          state: 'succeeded',
          runId: 9,
          scenario: 'capability-corpus',
          artifact: {
            artifactKind: 'root',
            artifactId: 'canonical-root:0000',
            rootId: 'frontier-render-capability-root',
            sourceSnapshotHash: `sha256:${'a'.repeat(64)}`,
            rootIds: ['frontier-render-capability-root'],
            sha256: `sha256:${'0'.repeat(64)}`,
            width: 1,
            height: 1,
            renderer: {
              rendererId: 'render-core',
              buildId: `sha256:${'c'.repeat(64)}`,
              backend: 'wasm-skia',
              colorProfile: 'srgb',
            },
            byteLength: 1,
            chunkCount: 1,
          },
        });
      },
    });
    await assert.rejects(
      harness.run('capability-corpus'),
      /PNG digest does not match the manifest/i,
    );
  });

  it('returns typed missing-font readiness evidence and never accepts PNG chunks for it', async () => {
    const failed = JSON.stringify({
      schemaVersion: 1,
      state: 'failed',
      runId: 4,
      scenario: 'missing-font-readiness',
      errors: [
        {
          kind: 'candidate-failure',
          stage: 'canonical-root',
          artifactId: 'canonical-root:0000',
          failure: {
            kind: 'missing-font',
            resourceId: 'font:frontier-render-missing',
          },
        },
      ],
    });
    let reads = 0;
    const harness = createCandidateRenderHarness(WEB_TARGET, {
      clickControl: async () => undefined,
      findByAccessibleName: async (name) =>
        name.startsWith('Candidate render PNG run 4 chunk') ? [] : [{}],
      readAccessibleValue: async (_element, name) => {
        if (name !== 'Candidate render status') return '';
        reads += 1;
        return reads === 1
          ? JSON.stringify({ schemaVersion: 1, state: 'idle', runId: 0 })
          : failed;
      },
    });
    const result = await harness.run('missing-font-readiness');
    assert.equal(result.status.state, 'failed');
    assert.deepEqual(result.pngBytes, undefined);
    assert.equal(result.status.errors[0]?.kind, 'candidate-failure');
  });

  it('rejects stale completions, duplicate chunks, and any readiness bytes', async () => {
    const harness = createCandidateRenderHarness(WEB_TARGET, {
      clickControl: async () => undefined,
      findByAccessibleName: async (name) => {
        if (name === 'Candidate render PNG chunk 0') return [{}, {}];
        return [{}];
      },
      readAccessibleValue: async (_element, name) =>
        name === 'Candidate render status'
          ? JSON.stringify({
              schemaVersion: 1,
              state: 'failed',
              runId: 0,
              scenario: 'missing-font-readiness',
              errors: [
                {
                  kind: 'bridge-failure',
                  message: 'stale',
                },
              ],
            })
          : Buffer.of(1).toString('base64'),
    });
    await assert.rejects(
      harness.run('missing-font-readiness'),
      /completion runId must be greater than previous runId/,
    );
  });

  it('never accepts a retained PNG chunk from an earlier run', async () => {
    const byte = Buffer.of(0x7f);
    let statusReads = 0;
    const harness = createCandidateRenderHarness(WEB_TARGET, {
      clickControl: async () => undefined,
      findByAccessibleName: async (name) => {
        if (name === 'Candidate render PNG chunk 0') return [{}];
        if (name === 'Candidate render PNG chunk 1') return [];
        if (name.startsWith('Candidate render PNG run 9 chunk')) return [];
        return [{}];
      },
      readAccessibleValue: async (_element, name) => {
        if (name !== CANDIDATE_RENDER_STATUS_NAME)
          return byte.toString('base64');
        statusReads += 1;
        if (statusReads === 1) {
          return JSON.stringify({
            schemaVersion: 1,
            state: 'rendering',
            runId: 8,
            scenario: 'capability-corpus',
          });
        }
        return JSON.stringify({
          schemaVersion: 1,
          state: 'succeeded',
          runId: 9,
          scenario: 'capability-corpus',
          artifact: {
            artifactKind: 'root',
            artifactId: 'canonical-root:0000',
            rootId: 'frontier-render-capability-root',
            sourceSnapshotHash: `sha256:${'a'.repeat(64)}`,
            rootIds: ['frontier-render-capability-root'],
            sha256: `sha256:${createHash('sha256').update(byte).digest('hex')}`,
            width: 1,
            height: 1,
            renderer: {
              rendererId: 'render-core',
              buildId: `sha256:${'c'.repeat(64)}`,
              backend: 'wasm-skia',
              colorProfile: 'srgb',
            },
            byteLength: 1,
            chunkCount: 1,
          },
        });
      },
    });

    await assert.rejects(
      harness.run('capability-corpus'),
      /run 9 chunk 0.*found 0/i,
    );
  });
});
