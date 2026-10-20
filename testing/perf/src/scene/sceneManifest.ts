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
      'c5f4e2dec69ef76de8e0e31deac4c2886e7be8fc20ad2eb39014aa2cd14da6db',
  },
  'mixed-4506': {
    nodeCount: 4506,
    sha256:
      '927045d3f1a2f3f78da7612ddfaca1ef42a68d765223154937f93fc069b1b73d',
  },
  'mixed-15006': {
    nodeCount: 15006,
    sha256:
      '8393c439e266270c3453e2ec8dc2b4184c711af6bf4f071ff24a8e1c8492f271',
  },
  'selection-mixed-10000': {
    nodeCount: 10000,
    sha256:
      'dfe727e459aca6d44d244a0292f43df44520607b91371fe21a74b25c5c93a316',
  },
  'selection-mixed-1000': {
    nodeCount: 1000,
    sha256:
      '7cdd0b588a6a153ebf2822bef09e9cc2965d00f6cc9f6b843d77ab57beb02732',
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
