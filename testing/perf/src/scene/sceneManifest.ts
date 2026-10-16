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
      'ad618f7d7258317f9c9d0db1b0eaacca61a0b32d4a508049a180760390eb117f',
  },
  'mixed-4506': {
    nodeCount: 4506,
    sha256:
      'cb728309ae0fadf41b928d560dec6c69071a5d7579df87039f4db8a4e1e9b37d',
  },
  'mixed-15006': {
    nodeCount: 15006,
    sha256:
      '40cd24e1695524308c72e958372ae026f0854b9d54e6a7cb75005eb957e6fb85',
  },
};
