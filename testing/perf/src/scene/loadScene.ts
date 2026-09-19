import { sha256 } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { generateScene, type GeneratedScene } from './generateScene';
import { SCENE_MANIFEST } from './sceneManifest';

/**
 * Verified scenes, cached IN MEMORY per `sceneId` for the lifetime of THIS
 * PROCESS only — see `loadScene`'s doc comment for why this is safe and why
 * it can never go stale. Deliberately never `destroy()`ed: a cached entry's
 * `doc` must stay alive for as long as this process might still read from
 * it (its nodes — including any live text `Y.XmlFragment` — are only valid
 * while their `Y.Doc` is). The leak is bounded to at most one document per
 * distinct scene id this process ever loads, reclaimed when the process
 * exits.
 */
const verifiedSceneCache = new Map<string, Promise<GeneratedScene>>();

function verifiedScene(sceneId: string): Promise<GeneratedScene> {
  const cached = verifiedSceneCache.get(sceneId);
  if (cached) return cached;

  const pending = (async (): Promise<GeneratedScene> => {
    const manifestEntry = SCENE_MANIFEST[sceneId];
    if (!manifestEntry) {
      throw new Error(
        `loadScene: unknown scene id "${sceneId}" — known: ${Object.keys(SCENE_MANIFEST).join(', ')}`,
      );
    }
    const generated = await generateScene(sceneId);
    const actualHash = sha256(generated.update);
    if (actualHash !== manifestEntry.sha256) {
      await generated.doc.destroy();
      throw new Error(
        [
          `loadScene("${sceneId}"): the generated scene does not match its committed hash.`,
          `  expected sha256: ${manifestEntry.sha256}`,
          `  actual   sha256: ${actualHash}`,
          `buildBenchScene (or something it depends on) changed since "${sceneId}" was last blessed.`,
          `Re-bless with: pnpm --filter @repo/perf scenes:generate`,
        ].join('\n'),
      );
    }
    return generated;
  })();
  verifiedSceneCache.set(sceneId, pending);
  return pending;
}

/**
 * Hydrate scene `sceneId` into the FIRST page of an already-open
 * `WorkspaceDoc`.
 *
 * There is no committed scene-BYTES artifact. `NativeSceneSnapshotV4` (the
 * format originally planned) couldn't represent `buildBenchScene`'s flat
 * grids at all (see the block earlier in `task-9-report.md`); a committed
 * raw `WorkspaceDoc` capture could, but at ~28 MB for the largest scene it
 * was ALSO a single JSON line — the entire point of committing bytes was so
 * a scene change would be visible in review, and a one-line 28 MB blob gives
 * a reviewer nothing to read. A committed `sha256` constant
 * (`sceneManifest.ts`) gives the identical guarantee — a scene cannot change
 * silently — in a diff a person can actually read, and fails with a legible
 * message instead of a binary mismatch.
 *
 * The scene is regenerated fresh, in-process, through the exact pinned path
 * `cli/generateScenes.ts` uses to bless a hash (`generateScene`), and its
 * `sha256` is checked against `SCENE_MANIFEST` before any of it is used — a
 * mismatch throws, naming the scene id, both hashes, and the re-bless
 * command, rather than silently hydrating drifted content.
 *
 * MEASURED generation cost, this process, cold (`generateScene` alone, no
 * hashing/replay): mixed-1506 ~100-140ms, mixed-4506 ~270ms, mixed-15006
 * ~870-880ms — see task-9-report.md for the full measurement, the per-test
 * cost this implies, and the caching decision below. Verified scenes are
 * cached IN MEMORY per `sceneId` (`verifiedSceneCache` above): a scenario
 * that loads the SAME scene more than once — this module's own two-
 * iteration test does, and the clientId-pin proof test loads it twice more —
 * pays the generation + hash cost ONCE per process, not once per call. This
 * cannot go stale: the cache holds no cross-process state, so a code change
 * that alters `buildBenchScene`'s output is picked up the moment a NEW
 * process starts (the very next `pnpm test` invocation acts on the current
 * source), and WITHIN one process the source code cannot change mid-run, so
 * a cached, already-verified result stays valid for the rest of that run by
 * construction — there is no window where a stale cache entry could mask a
 * real drift.
 *
 * Every node this function inserts goes through `doc`'s own
 * `SceneGraph.addNode`, so every new Yjs item this produces is created under
 * `doc.ydoc`'s OWN client id — whichever one the CALLER pinned when it
 * created `doc` (the perf harness pins `clientId: 1`; see
 * `src/boot/bootEditor.ts`). The scene lives on an entirely separate
 * generation document (`generateScene`'s `doc`, cached — see above); only
 * its plain-data nodes cross into `doc` here, never any of its own Yjs
 * items, so that document's own (uncontrolled) client id has no path to
 * reach anything this function's caller later writes.
 */
export async function loadScene(
  doc: WorkspaceDoc,
  sceneId: string,
): Promise<void> {
  const generated = await verifiedScene(sceneId);
  const sourceGraph = generated.page.sceneGraph;
  const targetPage = doc.getPages()[0];
  if (!targetPage) {
    throw new Error(`loadScene("${sceneId}"): target document has no pages`);
  }
  const targetGraph = targetPage.sceneGraph;
  await doc.ephemeral(() => {
    const visited = new Set<string>();
    const copy = (id: string): void => {
      if (visited.has(id)) return;
      visited.add(id);
      const node = sourceGraph.getNode(id);
      if (!node) {
        throw new Error(
          `loadScene("${sceneId}"): missing source node "${id}"`,
        );
      }
      targetGraph.addNode(node, node.parentId);
      for (const childId of sourceGraph.getChildIds(id)) copy(childId);
    };
    for (const rootId of sourceGraph.getRootIds()) copy(rootId);
  });
}
