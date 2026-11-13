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
      'e3574adb70b8f6f8867f31ae4b769866abbe287b1cd5ea93f1059418c759ae7a',
  },
  'mixed-4506': {
    nodeCount: 4506,
    sha256:
      '98367f57149ad2ede5d0aed4d057abe1d655c2421e837d0b5a1cc57cbd9e36c7',
  },
  'mixed-15006': {
    nodeCount: 15006,
    sha256:
      'd11c035baf0074443545ae5bf9696c23ca81d292522ffb1f49688daecdc9531b',
  },
  'selection-mixed-10000': {
    nodeCount: 10000,
    sha256:
      'd6dfbd82171d26d8d6c6dc228f818d125c6132412edbee06918d777f1c774bc6',
  },
  'selection-mixed-1000': {
    nodeCount: 1000,
    sha256:
      '5f28aff4a9740fd461f1cf9341e9ef84043eb661cf7bde4b356e6bc54ae8ea59',
  },
  'selection-plain-1000': {
    nodeCount: 1000,
    sha256:
      '8d8dfadae7cd20c122f03e61108018067ff8945195f8a4601c533ab504e353ab',
  },
  'selection-auto-layout-1000': {
    nodeCount: 1000,
    sha256:
      'a79c57b385b7a7970f81517ebafaa9a2f1271d382584a430e87e84703af9add4',
  },
  'selection-instances-1000': {
    nodeCount: 1000,
    sha256:
      '0fc6011bf0150262b1169832be4e8fabec277519b60d5a5b12be44cd882b50d1',
  },
  'programs-51': {
    nodeCount: 51,
    sha256:
      '1e757c5c182eba478b1a8cc091bd2c1b37f51859a3e62d8f4e43b5f6d1a0c670',
  },
};
