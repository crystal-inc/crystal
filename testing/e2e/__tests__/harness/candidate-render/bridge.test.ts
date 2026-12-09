import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS,
  parseCandidateRenderStatus,
  reassembleCandidateRenderPng,
  type CandidateRenderSucceededStatus,
} from '../../../harness/candidate-render/bridge.ts';

const SHA_A = `sha256:${'a'.repeat(64)}`;
const SHA_B = `sha256:${'b'.repeat(64)}`;

function success(
  byteLength: number,
  chunkCount: number,
): CandidateRenderSucceededStatus {
  return parseCandidateRenderStatus(
    JSON.stringify({
      schemaVersion: 1,
      state: 'succeeded',
      runId: 7,
      scenario: 'capability-corpus',
      artifact: {
        artifactKind: 'root',
        artifactId: 'canonical-root:0000',
        rootId: 'frontier-render-capability-root',
        sourceSnapshotHash: SHA_A,
        rootIds: ['frontier-render-capability-root'],
        sha256: SHA_B,
        width: 960,
        height: 640,
        renderer: {
          rendererId: 'render-core',
          buildId: SHA_A,
          backend: 'wasm-skia',
          colorProfile: 'srgb',
        },
        byteLength,
        chunkCount,
      },
    }),
  ) as CandidateRenderSucceededStatus;
}

function fullChunk(fill: number): string {
  return Buffer.alloc(
    CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes,
    fill,
  ).toString('base64');
}

describe('frontier render bridge status parser', () => {
  it('accepts each closed status state and the typed missing-font evidence', () => {
    assert.deepEqual(
      parseCandidateRenderStatus(
        JSON.stringify({ schemaVersion: 1, state: 'idle', runId: 0 }),
      ),
      { schemaVersion: 1, state: 'idle', runId: 0 },
    );
    assert.deepEqual(
      parseCandidateRenderStatus(
        JSON.stringify({
          schemaVersion: 1,
          state: 'rendering',
          runId: 1,
          scenario: 'capability-corpus',
        }),
      ),
      {
        schemaVersion: 1,
        state: 'rendering',
        runId: 1,
        scenario: 'capability-corpus',
      },
    );
    assert.deepEqual(
      parseCandidateRenderStatus(
        JSON.stringify({
          schemaVersion: 1,
          state: 'failed',
          runId: 2,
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
        }),
      ),
      {
        schemaVersion: 1,
        state: 'failed',
        runId: 2,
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
      },
    );
  });

  it('rejects oversized raw JSON before parsing and rejects unknown or missing keys', () => {
    assert.throws(
      () =>
        parseCandidateRenderStatus(
          ' '.repeat(
            CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxStatusJsonCodeUnits + 1,
          ),
        ),
      /status JSON exceeds 32768 code units/,
    );
    assert.throws(
      () =>
        parseCandidateRenderStatus(
          JSON.stringify({
            schemaVersion: 1,
            state: 'idle',
            runId: 0,
            hostile: true,
          }),
        ),
      /unknown field.*hostile/,
    );
    assert.throws(
      () =>
        parseCandidateRenderStatus(
          JSON.stringify({ schemaVersion: 1, state: 'rendering', runId: 1 }),
        ),
      /scenario is required/,
    );
  });

  it('rejects unsafe counts, identities, roots, hashes, and impossible byte manifests', () => {
    for (const runId of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(
        () =>
          parseCandidateRenderStatus(
            JSON.stringify({ schemaVersion: 1, state: 'idle', runId }),
          ),
        /runId/,
      );
    }

    for (const mutation of [
      (artifact: Record<string, unknown>) => (artifact.byteLength = 0),
      (artifact: Record<string, unknown>) => (artifact.byteLength = 1.5),
      (artifact: Record<string, unknown>) =>
        (artifact.byteLength =
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes + 1),
      (artifact: Record<string, unknown>) => (artifact.chunkCount = 0),
      (artifact: Record<string, unknown>) =>
        (artifact.chunkCount =
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxChunks + 1),
      (artifact: Record<string, unknown>) => (artifact.chunkCount = 2),
      (artifact: Record<string, unknown>) => (artifact.rootIds = []),
      (artifact: Record<string, unknown>) =>
        (artifact.rootIds = Array.from(
          { length: CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxRootIds + 1 },
          (_, index) => `root-${index}`,
        )),
      (artifact: Record<string, unknown>) =>
        (artifact.rootIds = ['duplicate', 'duplicate']),
      (artifact: Record<string, unknown>) =>
        (artifact.rootIds = ['different-root']),
      (artifact: Record<string, unknown>) =>
        (artifact.artifactId = 'root:hostile'),
      (artifact: Record<string, unknown>) =>
        (artifact.sourceSnapshotHash = 'sha256:ABC'),
      (artifact: Record<string, unknown>) => (artifact.sha256 = 'sha256:ABC'),
      (_artifact: Record<string, unknown>, renderer: Record<string, unknown>) =>
        (renderer.buildId = 'unprefixed-build'),
      (_artifact: Record<string, unknown>, renderer: Record<string, unknown>) =>
        (renderer.rendererId = 'r'.repeat(
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxIdentityStringCodeUnits + 1,
        )),
    ]) {
      const candidate = structuredClone(success(1, 1)) as unknown as Record<
        string,
        unknown
      >;
      const artifact = candidate.artifact as Record<string, unknown>;
      const renderer = artifact.renderer as Record<string, unknown>;
      mutation(artifact, renderer);
      assert.throws(() =>
        parseCandidateRenderStatus(JSON.stringify(candidate)),
      );
    }
  });

  it('owns and freezes parsed arrays and nested evidence', () => {
    const parsed = success(1, 1);
    assert.notEqual(parsed.artifact.rootIds, undefined);
    assert.equal(Object.isFrozen(parsed), true);
    assert.equal(Object.isFrozen(parsed.artifact), true);
    assert.equal(Object.isFrozen(parsed.artifact.rootIds), true);
    assert.equal(Object.isFrozen(parsed.artifact.renderer), true);
  });

  it('rejects malformed fields inside every closed candidate-failure variant', () => {
    const failed = {
      schemaVersion: 1,
      state: 'failed',
      runId: 2,
      scenario: 'capability-corpus',
      errors: [
        {
          kind: 'candidate-failure',
          stage: 'canonical-root',
          artifactId: 'canonical-root:0000',
          failure: {
            kind: 'layout-unsettled',
            passes: 1,
            stages: ['layout'],
          },
        },
      ],
    };
    for (const failure of [
      { kind: 'layout-unsettled', passes: '1', stages: ['layout'] },
      { kind: 'layout-unsettled', passes: 1, stages: {} },
      { kind: 'missing-font', resourceId: '' },
      { kind: 'unsupported-font', resourceId: 'font', reason: 1 },
      {
        kind: 'invalid-resource-acknowledgement',
        issue: 'hostile',
        resourceKind: 'font',
        resourceId: 'font',
      },
      { kind: 'render-incomplete', frames: 1.5, elapsedMs: 2 },
      {
        kind: 'resource-limit',
        limit: 'hostile',
        actual: 1,
        maximum: 2,
      },
      {
        kind: 'operation-failed',
        operation: 'hostile',
        code: 'internal-error',
        rootId: {},
        message: 'failure',
      },
    ]) {
      const candidate = structuredClone(failed);
      (candidate.errors[0] as { failure: unknown }).failure = failure;
      assert.throws(() =>
        parseCandidateRenderStatus(JSON.stringify(candidate)),
      );
    }
  });
});

describe('frontier render base64 reassembly', () => {
  it('reassembles canonical chunks into a fresh owned buffer', () => {
    const bytes = Buffer.alloc(
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes + 3,
      0x5a,
    );
    const chunks = [
      bytes
        .subarray(0, CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes)
        .toString('base64'),
      bytes
        .subarray(CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes)
        .toString('base64'),
    ];
    const result = reassembleCandidateRenderPng(
      success(bytes.length, chunks.length),
      chunks,
    );
    assert.deepEqual(result, bytes);
    assert.notEqual(result.buffer, bytes.buffer);
  });

  it('accepts the exact 4 MiB/342-chunk maximum', () => {
    const chunks = Array.from(
      { length: CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxChunks },
      (_, index) =>
        index === CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxChunks - 1
          ? Buffer.alloc(4 * 1024, 0x7f).toString('base64')
          : fullChunk(index % 251),
    );
    const result = reassembleCandidateRenderPng(
      success(CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes, chunks.length),
      chunks,
    );
    assert.equal(
      result.length,
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxPngBytes,
    );
  });

  it('rejects sparse/extra chunks and invalid per-chunk size sequencing', () => {
    const status = success(
      CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes + 1,
      2,
    );
    assert.throws(
      () => reassembleCandidateRenderPng(status, [fullChunk(1)]),
      /manifest declares 2 chunks.*received 1/,
    );
    assert.throws(
      () =>
        reassembleCandidateRenderPng(status, [
          fullChunk(1),
          Buffer.of(2).toString('base64'),
          Buffer.of(3).toString('base64'),
        ]),
      /manifest declares 2 chunks.*received 3/,
    );
    assert.throws(
      () =>
        reassembleCandidateRenderPng(status, [
          Buffer.alloc(
            CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes - 1,
          ).toString('base64'),
          Buffer.of(2, 3).toString('base64'),
        ]),
      /non-final chunk 0 must decode to 12288 bytes/,
    );
    assert.throws(
      () =>
        reassembleCandidateRenderPng(success(1, 1), [
          Buffer.alloc(0).toString('base64'),
        ]),
      /final chunk must decode to 1\.\.12288 bytes/,
    );
  });

  it('rejects oversized, non-canonical, malformed, and decoded-oversize base64 before aggregation', () => {
    const status = success(1, 1);
    for (const [chunk, pattern] of [
      [
        'A'.repeat(
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.maxBase64ChunkCodeUnits + 1,
        ),
        /exceeds 16384 code units/,
      ],
      ['A===', /canonical RFC 4648 base64/],
      ['AA=A', /canonical RFC 4648 base64/],
      ['AA-A', /canonical RFC 4648 base64/],
      ['Zg', /length must be divisible by four/],
      ['Zh==', /canonical base64 re-encoding/],
      [
        Buffer.alloc(
          CANDIDATE_RENDER_E2E_TRANSPORT_LIMITS.chunkBytes + 1,
        ).toString('base64'),
        /decodes above 12288 bytes/,
      ],
    ] as const) {
      assert.throws(
        () => reassembleCandidateRenderPng(status, [chunk]),
        pattern,
      );
    }
  });
});
