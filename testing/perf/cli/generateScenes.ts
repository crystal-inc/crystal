/**
 * Regenerates the committed scene snapshots `loadScene` reads. Run
 * EXPLICITLY — this script is never invoked by `test`, `check-types`, `lint`,
 * or any `pre*`/`post*` hook. A scene that changes silently invalidates every
 * stored baseline a later task's CI gate compares against.
 *
 *   pnpm --filter @repo/perf scenes:generate
 *   pnpm --filter @repo/perf exec tsx cli/generateScenes.ts
 *
 * ## Why the artifact is a raw Yjs capture, not `NativeSceneSnapshotV4`
 *
 * The first attempt at this generator used `@repo/engine/serialization`'s
 * `NativeSceneSnapshotV4` (`encodeNativeSceneSnapshot` /
 * `decodeNativeSceneSnapshot`), the format `createWorkspaceFromNativeSnapshot`
 * consumes. It cannot represent these scenes: `NATIVE_SCENE_SNAPSHOT_LIMITS`
 * caps `maxRoots` at 256 and `maxNodes` at 10,000
 * (`packages/engine/src/serialization/nativeSceneSnapshotTypes.ts`), and
 * `buildBenchScene`'s grids are FLAT — most nodes are top-level siblings, not
 * descendants of a few containers. Measured: `buildBenchScene`'s own
 * `mixed-1k` catalog entry alone produces 1,005 roots, ~4x the cap, before
 * `maxNodes` even becomes relevant. Those caps are a deliberate trust
 * boundary for UNTRUSTED payloads (candidate operations, checkpoints,
 * `.fig`/native-file import) — raising them to fit a benchmark fixture would
 * weaken a security-relevant limit for a reason that has nothing to do with
 * it. See `task-9-report.md` for the full measured blocker and the ruling
 * that replaced this approach.
 *
 * The artifact here is instead the document's own capture/restore pair —
 * `WorkspaceDoc.captureSnapshot()` → `{ workspaceId, update, revision }`, a
 * raw Yjs update with no root or node ceiling — base64-encoded into JSON so
 * it can live in a `.json` file. `loadScene` is the reader; see its doc
 * comment for how the bytes get from there into a live `WorkspaceDoc`
 * without colliding with that document's own bootstrapped page.
 *
 * ## Byte-identical across regenerations
 *
 * A raw Yjs update is sensitive to FIVE sources of non-determinism the
 * renderer's OWN delta protocol is provably immune to (see the engine
 * README's "What is deliberately not reset" note) — because this format
 * embeds them directly rather than interning them:
 *
 *   - the Yjs client id — varint-encoded into every scalar write; pinned via
 *     `WorkspaceDocOptions.clientId` (measured ~16% byte swing between
 *     `clientId` magnitudes in `clientIdDeterminism.test.ts`);
 *   - `generateId()`'s counter (`@repo/shared`) — node id STRINGS land
 *     directly in these bytes;
 *   - `Math.random()` jitter in `jittered-fractional-indexing`'s `sys:index`
 *     keys — same reason;
 *   - `crypto.randomUUID()` — `WorkspaceDoc`'s own bootstrap mints the
 *     default page's id this way;
 *   - `Date.now()` — that same bootstrap stamps `meta.createdAt` /
 *     `meta.updatedAt` with it.
 *
 * `withPinnedNonDeterminism` (shared with `clientIdDeterminism.test.ts`) pins
 * the last four; `GENERATOR_CLIENT_ID` below pins the Yjs client id, to the
 * SAME value the harness's `bootEditor` pins documents to, so the pin a
 * scene is captured under matches the pin every document that later loads it
 * runs under. That equality isn't required for correctness — `loadScene`
 * never writes using the captured document's client id (see its doc
 * comment) — but keeping them equal means a byte-level diff of two ordinary
 * captures is never explained by "different constant," only by an actual
 * scene change. MEASURED: two full regenerations of all three scenes produce
 * byte-identical files (`sha256sum` equal) with this pinning in place.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SceneGraph } from '@repo/engine/scene';
import { WorkspaceDoc } from '@repo/workspace';
import { buildBenchScene, buildMixed } from '@repo/product/bench';

import { withPinnedNonDeterminism } from '../src/env/withPinnedNonDeterminism';

const SCENES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../scenes');
const GENERATOR_CLIENT_ID = 1; // same pin `bootEditor` gives every document

interface SceneSpec {
  /** File stem — `<id>.snapshot.json`. Named for the scene's ACTUAL total
   *  node count (confirmed by this script's own console output at
   *  generation time), not the grid-cell count `buildMixed` takes as input —
   *  ~5% of cells become a 10-child frame, so total nodes run ~1.5x cells. */
  readonly id: string;
  readonly build: (graph: SceneGraph) => void;
}

// Roughly an order apart end to end (smallest → largest ≈ 10x) so a later
// scaling gate has separated points, reusing buildBenchScene's own mixed-1k
// (1,000 cells) and mixed-10k (10,000 cells) catalog entries at the ends and
// buildMixed's exported general form at 3,000 cells for the middle point —
// the SAME grid generator all three catalog sizes already use, not a second
// implementation that merely resembles it.
const SCENES: readonly SceneSpec[] = [
  { id: 'mixed-1506', build: (g) => buildBenchScene(g, 'mixed-1k') },
  { id: 'mixed-4506', build: (g) => buildMixed(g, 3000) },
  { id: 'mixed-15006', build: (g) => buildBenchScene(g, 'mixed-10k') },
];

async function generate(spec: SceneSpec): Promise<void> {
  const doc = await withPinnedNonDeterminism(() =>
    WorkspaceDoc.createEphemeral({
      workspaceId: `perf-scene-${spec.id}`,
      workspaceName: spec.id,
      clientId: GENERATOR_CLIENT_ID,
    }),
  );
  try {
    const page = doc.getPages()[0]!;
    await withPinnedNonDeterminism(() =>
      doc.atomic('Generate scene', () => spec.build(page.sceneGraph)),
    );

    const actualNodeCount = page.sceneGraph.getAllNodes().size;
    const snapshot = doc.captureSnapshot();
    const stored = {
      workspaceId: snapshot.workspaceId,
      revision: snapshot.revision,
      update: Buffer.from(snapshot.update).toString('base64'),
    };
    const json = `${JSON.stringify(stored)}\n`;

    mkdirSync(SCENES_DIR, { recursive: true });
    const filePath = resolve(SCENES_DIR, `${spec.id}.snapshot.json`);
    writeFileSync(filePath, json, 'utf8');

    console.log(
      `wrote ${filePath} — ${actualNodeCount} nodes, ${Buffer.byteLength(json, 'utf8')} bytes (update: ${snapshot.update.byteLength} bytes)`,
    );
    if (String(actualNodeCount) !== spec.id.split('-')[1]) {
      console.warn(
        `  NOTE: scene id "${spec.id}" no longer matches its actual node count ${actualNodeCount} — rename the id (and its callers) to match.`,
      );
    }
  } finally {
    await doc.destroy();
  }
}

// Sequential on purpose: each write's console output should appear in scene
// order, and nothing here benefits from running concurrently.
for (const spec of SCENES) {
  await generate(spec);
}
