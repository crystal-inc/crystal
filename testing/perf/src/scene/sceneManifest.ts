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
    sha256: 'ab49eedf4b73c970b4135e4ad0aa4064da33efea7df2e5b51349024e33ac3605',
  },
  'mixed-4506': {
    nodeCount: 4506,
    sha256: '19eab0636ad5cb9d9e2d4214a79fc52317765a900a8b538a6cd0f740d9cde504',
  },
  'mixed-15006': {
    nodeCount: 15006,
    sha256: '9a9a2923a46b880f6d8a6983716e8b44a01929f38e48cdcb194dd6095e76ca3a',
  },
  'selection-mixed-10000': {
    nodeCount: 10000,
    sha256: '557aa678d7c67d70f00b48ca08af217565a0000970315f2bc11f75a0884296fe',
  },
  'selection-mixed-1000': {
    nodeCount: 1000,
    sha256: '63f1540de117c031f2936f8007595f0887e355d3fc3466ebc159dd493eb40295',
  },
  'selection-plain-1000': {
    nodeCount: 1000,
    sha256: 'c046d1267ea04ef6ec329aca49de56349d7cd67073938063bb0cf97d7f1d0b7a',
  },
  'selection-auto-layout-1000': {
    nodeCount: 1000,
    sha256: '74381d589495f21f4d4a06c163a93de5c7efafe3f05bdfb35590aca5672f600e',
  },
  'selection-instances-1000': {
    nodeCount: 1000,
    sha256: '13a64261ed2d67a5abc46057f6daff1ff90474ec8770c40c75fa0c197f4322cb',
  },
  'programs-51': {
    nodeCount: 51,
    sha256: '56866d2e7c30f0253706454a54a35ca03af2bee2ba3bb1842545c485bb942a68',
  },
};
