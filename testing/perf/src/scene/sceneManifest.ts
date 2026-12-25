/**
 * The committed content-identity gate for each scene in `sceneCatalog.ts`.
 *
 * There is no committed scene-bytes artifact; see `loadScene.ts`'s doc
 * comment for why (`mixed-15006.snapshot.json` was a single-line 28 MB blob;
 * a scene change was invisible in review no matter how large the diff got).
 * `loadScene` regenerates a scene fresh, in-process, through the exact same
 * pinned generator this file's own writer (`cli/generateScenes.ts`) uses,
 * and refuses to use it unless its `sha256` (of the raw
 * `WorkspaceDoc.captureSnapshot().update` bytes) matches the constant
 * recorded here. A mismatch is a drift in `buildBenchScene` (or something it
 * depends on) since this file was last written: the fix is to re-bless, not
 * to hand-edit a hash.
 *
 * Regenerated ONLY by running:
 *
 *   pnpm --filter @repo/perf scenes:generate
 *
 * Never hand-edited, never a side effect of running tests or of any
 * `pre*`/`post*` hook.
 */
export interface SceneManifestEntry {
  readonly nodeCount: number;
  readonly sha256: string;
}

export const SCENE_MANIFEST: Readonly<Record<string, SceneManifestEntry>> = {
  'mixed-1506': {
    nodeCount: 1506,
    sha256: '04ec0670e21d40daed3618282979c0d74675908c161905c0fceda23aa3c14b62',
  },
  'mixed-4506': {
    nodeCount: 4506,
    sha256: 'b18687b9926bd2e1ffd3cbdcd99fc6a0bfe0f1e06d1846798a789a633ccdbf9d',
  },
  'mixed-15006': {
    nodeCount: 15006,
    sha256: 'a2bebbf0bad13c9e157b76f07713b3d0ab66d1768a7cc36645e4f95561608ee8',
  },
  'selection-mixed-10000': {
    nodeCount: 10000,
    sha256: 'd364bb1141225e397c363a364240cb839415e5cbdfc571e4b77c444a8a0d9808',
  },
  'selection-mixed-1000': {
    nodeCount: 1000,
    sha256: '5416f9f04afdeecdc11425415e2d9e335fe5c2077ea20b3e1ba131e9702fbb72',
  },
  'selection-plain-1000': {
    nodeCount: 1000,
    sha256: 'e3ab20327a8f1d783d2c871aa6f887db413e6cedb1ee27298fb496b055d67ed4',
  },
  'selection-auto-layout-1000': {
    nodeCount: 1000,
    sha256: '997b3287bb1ec2d01116036ff7d26940f1ea51655a4dbecca2e053e9fa2c92a3',
  },
  'selection-instances-1000': {
    nodeCount: 1000,
    sha256: '99084547188dd9493ca2a376369810ffd075222e84eb39ebc9fed288bd463759',
  },
  'programs-51': {
    nodeCount: 51,
    sha256: '19194d6ef0a58d91a846df9d32ae2a0957f14b0935462a8ea761fd314f5dfa4e',
  },
};
