/**
 * Re-blesses `src/scene/sceneManifest.ts` — the committed `sha256` (+ node
 * count) per scene id that `loadScene` checks a freshly regenerated scene
 * against before using it. Run EXPLICITLY — this script is never invoked by
 * `test`, `check-types`, `lint`, or any `pre*`/`post*` hook. A scene that
 * changes silently invalidates every stored baseline a later task's CI gate
 * compares against; a hash mismatch failing `loadScene` is exactly the
 * signal that this needs to be run.
 *
 *   pnpm --filter @repo/perf scenes:generate
 *   pnpm --filter @repo/perf exec tsx cli/generateScenes.ts
 *
 * ## Why a committed hash, not committed bytes
 *
 * Two earlier attempts are worth knowing before touching this file — see
 * `task-9-report.md` for the full history and measurements:
 *
 *   1. `NativeSceneSnapshotV4` (`@repo/engine/serialization`) cannot
 *      represent these scenes at all — `NATIVE_SCENE_SNAPSHOT_LIMITS` caps
 *      `maxRoots` at 256 and `maxNodes` at 10,000, and `buildBenchScene`'s
 *      grids are FLAT (mixed-1k alone needs 1,005 roots). Those caps are a
 *      deliberate trust boundary for UNTRUSTED payloads (candidate
 *      operations, checkpoints, `.fig`/native-file import); raising them to
 *      fit a benchmark fixture would weaken a security-relevant limit for a
 *      reason unrelated to it.
 *   2. A committed raw `WorkspaceDoc.captureSnapshot()` JSON blob (base64
 *      update bytes) CAN represent them, with no root/node ceiling — but at
 *      ~28 MB for the largest scene it was also a SINGLE JSON LINE. The
 *      entire point of committing bytes was so a scene change would be
 *      visible in review; git reports "1 line changed" on a one-line 28 MB
 *      blob and no reviewer reads it. That benefit didn't exist.
 *
 * A committed `sha256` constant gives the identical guarantee — a scene
 * cannot change silently — in a diff a person can actually read (a 64-hex-
 * character string plus a node count), and fails with a legible message
 * (scene id, both hashes, this command) instead of a binary mismatch. The
 * generator was already proven byte-identical across runs, so the bytes
 * never carried information the hash doesn't.
 *
 * ## What this script does
 *
 * For each scene in `sceneCatalog.ts`: build it through `generateScene` (the
 * SAME pinned path `loadScene` verifies against — one generation function,
 * not a bless-time copy that could drift), hash the raw
 * `captureSnapshot().update` bytes, print the old vs. new hash so a
 * regeneration that changed nothing is visibly a no-op, and rewrite
 * `sceneManifest.ts` with the freshly computed `{ nodeCount, sha256 }` per
 * scene id.
 */
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sha256 } from '@repo/shared';
import { generateScene } from '../src/scene/generateScene';
import { SCENE_CATALOG } from '../src/scene/sceneCatalog';
import { SCENE_MANIFEST, type SceneManifestEntry } from '../src/scene/sceneManifest';

const MANIFEST_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../src/scene/sceneManifest.ts',
);

const MANIFEST_HEADER = `/**
 * The committed content-identity gate for each scene in \`sceneCatalog.ts\`.
 *
 * There is no committed scene-bytes artifact — see \`loadScene.ts\`'s doc
 * comment for why (\`mixed-15006.snapshot.json\` was a single-line 28 MB blob;
 * a scene change was invisible in review no matter how large the diff got).
 * \`loadScene\` regenerates a scene fresh, in-process, through the exact same
 * pinned generator this file's own writer (\`cli/generateScenes.ts\`) uses,
 * and refuses to use it unless its \`sha256\` (of the raw
 * \`WorkspaceDoc.captureSnapshot().update\` bytes) matches the constant
 * recorded here. A mismatch is a drift in \`buildBenchScene\` (or something it
 * depends on) since this file was last written — the fix is to re-bless, not
 * to hand-edit a hash.
 *
 * Regenerated ONLY by running:
 *
 *   pnpm --filter @repo/perf scenes:generate
 *
 * Never hand-edited, never a side effect of running tests or of any
 * \`pre*\`/\`post*\` hook.
 */
export interface SceneManifestEntry {
  readonly nodeCount: number;
  readonly sha256: string;
}

export const SCENE_MANIFEST: Readonly<Record<string, SceneManifestEntry>> = {`;

function renderManifestModule(
  entries: ReadonlyMap<string, SceneManifestEntry>,
): string {
  const rows = SCENE_CATALOG.map(({ id }) => {
    const entry = entries.get(id)!;
    return `  '${id}': {\n    nodeCount: ${entry.nodeCount},\n    sha256:\n      '${entry.sha256}',\n  },`;
  }).join('\n');

  return `${MANIFEST_HEADER}\n${rows}\n};\n`;
}

async function main(): Promise<void> {
  const nextEntries = new Map<string, SceneManifestEntry>();
  for (const spec of SCENE_CATALOG) {
    const generated = await generateScene(spec.id);
    try {
      const hash = sha256(generated.update);
      const before = SCENE_MANIFEST[spec.id];
      const changed = !before || before.sha256 !== hash;
      console.log(
        `${spec.id}: ${generated.nodeCount} nodes, sha256 ${hash}${changed ? `  (was: ${before ? before.sha256 : '<none>'})` : '  (unchanged)'}`,
      );
      nextEntries.set(spec.id, { nodeCount: generated.nodeCount, sha256: hash });
    } finally {
      await generated.doc.destroy();
    }
  }

  writeFileSync(MANIFEST_PATH, renderManifestModule(nextEntries), 'utf8');
  console.log(`wrote ${MANIFEST_PATH}`);
}

await main();
