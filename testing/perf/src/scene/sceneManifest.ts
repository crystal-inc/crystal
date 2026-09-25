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
      '7d68998d16ded22d2ea1744a5482a3f4d2ac8d7880d4da4032290191dd16ba62',
  },
  'mixed-4506': {
    nodeCount: 4506,
    sha256:
      'ce1c6ba2963fffff24cd0187ec4185e66e7efb8d93498ed0ca29c2a412c54670',
  },
  'mixed-15006': {
    nodeCount: 15006,
    sha256:
      '42bcf906814457380d9a060eca437e87d9537ddd0a1c7d3576689b72c823ae08',
  },
};
