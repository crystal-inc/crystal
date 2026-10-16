/**
 * Re-blesses `src/scene/sceneManifest.ts` — the committed `sha256` (+ node count) per scene
 * id that `loadScene` checks a freshly regenerated scene against. Run EXPLICITLY: never
 * invoked by `test`, `check-types`, `lint`, or any `pre*`/`post*` hook.
 *
 *   pnpm --filter @repo/perf scenes:generate
 *
 * Not committed scene bytes: `NativeSceneSnapshotV4` can't represent these flat grids at all
 * (its root/node caps are a deliberate trust boundary for untrusted payloads, not something to
 * raise for a fixture), and a raw `WorkspaceDoc.captureSnapshot()` blob is ~28 MB as a single
 * JSON line — invisible in review either way. A committed `sha256` gives the same
 * "cannot silently drift" guarantee in a diff a person can read.
 *
 * Builds each scene through `generateScene` — the SAME pinned path `loadScene` verifies
 * against, not a bless-time copy that could drift — hashes the raw `captureSnapshot().update`
 * bytes, and rewrites `sceneManifest.ts`.
 */
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sha256 } from '@repo/shared';
import { generateScene } from '../src/scene/generateScene';
import { SCENE_CATALOG } from '../src/scene/sceneCatalog';
import {
  SCENE_MANIFEST,
  type SceneManifestEntry,
} from '../src/scene/sceneManifest';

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
    const entry = entries.get(id);
    if (!entry)
      throw new Error(
        `No generated manifest entry for ${id}; include it with --scene`,
      );
    return `  '${id}': {\n    nodeCount: ${entry.nodeCount},\n    sha256:\n      '${entry.sha256}',\n  },`;
  }).join('\n');

  return `${MANIFEST_HEADER}\n${rows}\n};\n`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { scene: { type: 'string', multiple: true } },
    strict: true,
  });
  const requested = new Set(values.scene ?? []);
  for (const id of requested) {
    if (!SCENE_CATALOG.some((scene) => scene.id === id))
      throw new Error(`Unknown scene: ${id}`);
  }
  const nextEntries = new Map<string, SceneManifestEntry>(
    Object.entries(SCENE_MANIFEST),
  );
  for (const spec of SCENE_CATALOG) {
    if (requested.size && !requested.has(spec.id)) continue;
    const generated = await generateScene(spec.id);
    try {
      const hash = sha256(generated.update);
      const before = SCENE_MANIFEST[spec.id];
      const changed = !before || before.sha256 !== hash;
      console.log(
        `${spec.id}: ${generated.nodeCount} nodes, sha256 ${hash}${changed ? `  (was: ${before ? before.sha256 : '<none>'})` : '  (unchanged)'}`,
      );
      nextEntries.set(spec.id, {
        nodeCount: generated.nodeCount,
        sha256: hash,
      });
    } finally {
      await generated.doc.destroy();
    }
  }

  writeFileSync(MANIFEST_PATH, renderManifestModule(nextEntries), 'utf8');
  console.log(`wrote ${MANIFEST_PATH}`);
}

await main();
