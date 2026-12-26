import { sha256 } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { generateScene, type GeneratedScene } from './generateScene';
import { SCENE_MANIFEST } from './sceneManifest';

/**
 * Verified scenes, cached IN MEMORY per `sceneId` for the lifetime of this process only;
 * see `loadScene`'s doc comment for why this can never go stale. Deliberately never
 * `destroy()`ed: a cached entry's `doc` must stay alive as long as its nodes (including any
 * live text `Y.XmlFragment`) might still be read. Leak bounded to one doc per distinct scene
 * id this process ever loads, reclaimed at process exit.
 */
const verifiedSceneCache = new Map<string, Promise<GeneratedScene>>();

/** The scene as `loadScene` would load it, for a caller that opens its captured bytes. */
export function verifiedScene(sceneId: string): Promise<GeneratedScene> {
  const cached = verifiedSceneCache.get(sceneId);
  if (cached) return cached;

  const pending = (async (): Promise<GeneratedScene> => {
    const manifestEntry = SCENE_MANIFEST[sceneId];
    if (!manifestEntry) {
      throw new Error(
        `loadScene: unknown scene id "${sceneId}"; known: ${Object.keys(SCENE_MANIFEST).join(', ')}`,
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
 * Hydrates scene `sceneId` into the FIRST page of an already-open `WorkspaceDoc`.
 *
 * No committed scene-BYTES artifact: a raw `WorkspaceDoc` capture is ~28 MB as a single JSON
 * line, giving a reviewer nothing to read. A committed `sha256` (`sceneManifest.ts`) gives the
 * same "cannot silently drift" guarantee in a diff a person can read. The scene is regenerated
 * fresh, in-process, through the exact pinned path `cli/generateScenes.ts` uses to bless a
 * hash, and checked against `SCENE_MANIFEST` before use: a mismatch throws naming the scene
 * id, both hashes, and the re-bless command.
 *
 * Verified scenes are cached IN MEMORY per `sceneId` (`verifiedSceneCache`, above) so a
 * scenario loading the same scene twice pays generation+hash once per process. This cannot go
 * stale: the cache holds no cross-process state, and source code cannot change mid-run.
 *
 * Program definitions the scene wrote are upserted into `doc.programs` before any node.
 *
 * Every node inserted goes through `doc`'s own `SceneGraph.addNode`, so it's created under
 * `doc.ydoc`'s OWN pinned client id: only PLAIN-DATA nodes cross from the generation document,
 * never its own Yjs items, so that document's uncontrolled client id has no path into anything
 * the caller later writes.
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
    // Definitions first: a program usage names its definition by id, and the
    // renderer's program channel registers whatever the document holds.
    for (const definition of generated.doc.programs.list())
      doc.programs.upsert(definition);
    // `ephemeral` excludes undo but does not group Yjs writes. One transaction
    // lets the sibling allocator append without re-sorting every prior root.
    targetGraph.batchUpdate(() => {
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
  });
}
