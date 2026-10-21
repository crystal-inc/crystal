/**
 * The committed content-identity gate for each scene in `sceneCatalog.ts`.
 *
 * There is no committed scene-bytes artifact — see `loadScene.ts`'s doc
 * comment for why (`mixed-15006.snapshot.json` was a single-line 28 MB blob;
 * a scene change was invisible in review no matter how large the diff got).
 * `loadScene` regenerates a scene fresh, in-process, through the exact same
 * pinned generator this file's own writer (`cli/generateScenes.ts`) uses,
 * and refuses to use it unless its `sha256` (of the raw
 * `WorkspaceDoc.captureSnapshot().update` bytes) matches the constant
 * recorded here. A mismatch is a drift in `buildBenchScene` (or something it
 * depends on) since this file was last written — the fix is to re-bless, not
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
    sha256:
      '2f199e9d7cb813e41118c7418c5560066630b7b72bebd2319fa86c7d29cdb6cc',
  },
  'mixed-4506': {
    nodeCount: 4506,
    sha256:
      '8536432b5857d39ddf372507af6c4e331a77b4a7ec5f72b5fc81b8e8ca120153',
  },
  'mixed-15006': {
    nodeCount: 15006,
    sha256:
      '3340fdca195c66faed04b0de7ee52419f2d83fe3e8e35d235ade2f5a2808886c',
  },
  'selection-mixed-10000': {
    nodeCount: 10000,
    sha256:
      'e0b3110fd161084d9fc79e10a85a8a7e129a6ae6eb42a8a5eefb124ebbd3fc93',
  },
  'selection-mixed-1000': {
    nodeCount: 1000,
    sha256:
      '53268091e546581ee13dafcf5caf22fe99244cf4453f4d3573ec4ccb1b09f49b',
  },
  'selection-plain-1000': {
    nodeCount: 1000,
    sha256:
      '309e1970b182b52ce13ba5385504784d4bcce97157633e8b3d6df281e9cb46eb',
  },
  'selection-auto-layout-1000': {
    nodeCount: 1000,
    sha256:
      'daf87bab4f3a89740e10c7bc472eeb427419f28b6bb10400a284e08675f8230a',
  },
  'selection-instances-1000': {
    nodeCount: 1000,
    sha256:
      'f3b3652b2f90b1eecb8dd3fa7a5be671f83eeea4a0c5ff94d1d71740ca60ed14',
  },
};
