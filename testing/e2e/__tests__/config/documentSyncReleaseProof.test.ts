import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertReleaseProof,
  lifecycleScenarios,
  type ReleaseProof,
} from '../../specs/editor/document-sync/releaseProof.ts';

// Synthetic validator inputs, never evidence that an upload ran.
function completeInput(): ReleaseProof {
  return {
    uploads: (['browser', 'packaged-macos'] as const).flatMap((platform) =>
      ([1, 3, 10, 127] as const).map((fixtureMiB) => ({
        platform,
        fixtureMiB,
        byteLength: fixtureMiB * 1024 * 1024 - 1000,
        elapsedMs: 1,
        requests: 1,
        peakRssMiB: 1,
        longestUploaderTaskMs: 100,
        reopened: true,
        artifact: 'synthetic-validator-input',
      })),
    ),
    lifecycle: (['browser', 'packaged-macos'] as const).flatMap((platform) =>
      lifecycleScenarios.map((scenario) => ({
        platform,
        scenario,
        passed: true,
        artifact: 'synthetic-validator-input',
      })),
    ),
    directConnect: (['browser', 'packaged-macos'] as const).flatMap(
      (platform) =>
        ([1, 3] as const).map((fixtureMiB) => ({
          platform,
          fixtureMiB,
          elapsedMs: 1,
          peakRssMiB: 1,
          artifact: 'synthetic-validator-input',
        })),
    ),
  };
}

test('release proof refuses browser-only success and missing lifecycle evidence', () => {
  const proof = completeInput();
  assert.doesNotThrow(() => assertReleaseProof(proof));
  assert.throws(() =>
    assertReleaseProof({
      ...proof,
      uploads: proof.uploads.filter((row) => row.platform === 'browser'),
    }),
  );
  assert.throws(() =>
    assertReleaseProof({ ...proof, lifecycle: proof.lifecycle.slice(1) }),
  );
});

test('release proof rejects a measured stall, failed reopen, or unmeasured RSS', () => {
  for (const change of [
    { longestUploaderTaskMs: 101 },
    { reopened: false },
    { peakRssMiB: Number.NaN },
  ]) {
    const proof = completeInput();
    proof.uploads[0] = { ...proof.uploads[0]!, ...change };
    assert.throws(() => assertReleaseProof(proof));
  }
});

test('release proof requires small-payload direct-connect comparisons', () => {
  assert.throws(() =>
    assertReleaseProof({ ...completeInput(), directConnect: [] }),
  );
});
