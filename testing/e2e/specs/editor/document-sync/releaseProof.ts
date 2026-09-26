/** Recorded observations only: missing measurements must never default to zero. */
export interface UploadProof {
  fixtureMiB: 1 | 3 | 10 | 127;
  platform: 'browser' | 'packaged-macos';
  byteLength: number;
  elapsedMs: number;
  requests: number;
  peakRssMiB: number;
  longestUploaderTaskMs: number;
  reopened: boolean;
  artifact: string;
}

export const lifecycleScenarios = [
  'mid-patch-interruption',
  'quit-relaunch',
  'sleep-wake',
  '401-sign-in',
  'second-client-broadcast',
  'incomplete-and-corrupt-unpublished',
] as const;

export interface ReleaseProof {
  uploads: UploadProof[];
  lifecycle: Array<{
    platform: UploadProof['platform'];
    scenario: (typeof lifecycleScenarios)[number];
    passed: boolean;
    artifact: string;
  }>;
  directConnect: Array<{
    platform: UploadProof['platform'];
    fixtureMiB: 1 | 3;
    elapsedMs: number;
    peakRssMiB: number;
    artifact: string;
  }>;
}

/** Throws on partial proof as well as a measured release-gate failure. */
export function assertReleaseProof(proof: ReleaseProof): void {
  const positive = (value: number, label: string) => {
    if (!Number.isFinite(value) || value <= 0) throw new Error(label);
  };
  for (const platform of ['browser', 'packaged-macos'] as const) {
    for (const fixtureMiB of [1, 3, 10, 127] as const) {
      const rows = proof.uploads.filter(
        (row) => row.platform === platform && row.fixtureMiB === fixtureMiB,
      );
      if (rows.length !== 1)
        throw new Error(`Missing or duplicate ${platform}/${fixtureMiB} proof`);
      const row = rows[0]!;
      positive(row.elapsedMs, 'Missing upload timing');
      positive(row.peakRssMiB, 'Missing process RSS measurement');
      positive(row.requests, 'Missing request count');
      if (!Number.isInteger(row.requests))
        throw new Error('Invalid request count');
      if (
        !Number.isInteger(row.byteLength) ||
        row.byteLength < fixtureMiB * 1024 * 1024 - 4096 ||
        row.byteLength > fixtureMiB * 1024 * 1024 ||
        !Number.isFinite(row.longestUploaderTaskMs) ||
        row.longestUploaderTaskMs < 0 ||
        row.longestUploaderTaskMs > 100 ||
        !row.reopened ||
        !row.artifact.trim()
      )
        throw new Error(`Failed ${platform}/${fixtureMiB} release gate`);
    }
    for (const scenario of lifecycleScenarios) {
      const rows = proof.lifecycle.filter(
        (row) => row.platform === platform && row.scenario === scenario,
      );
      if (rows.length !== 1 || !rows[0]!.passed || !rows[0]!.artifact.trim()) {
        throw new Error(`Missing or failed ${platform}/${scenario}`);
      }
    }
    for (const fixtureMiB of [1, 3] as const) {
      const rows = proof.directConnect.filter(
        (row) => row.platform === platform && row.fixtureMiB === fixtureMiB,
      );
      if (rows.length !== 1 || !rows[0]!.artifact.trim())
        throw new Error('Missing direct-connect baseline');
      positive(rows[0]!.elapsedMs, 'Missing direct-connect timing');
      positive(rows[0]!.peakRssMiB, 'Missing direct-connect RSS');
    }
  }
}
