import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { WorkspaceDoc, type WorkspaceDocumentSnapshot } from '@repo/workspace';

const SCENES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../scenes',
);

/**
 * On-disk shape of a committed scene: `WorkspaceDocumentSnapshot` with its
 * binary `update` base64-encoded so it can live in a `.json` file. See
 * `cli/generateScenes.ts` for the writer and why the artifact is a raw Yjs
 * capture rather than `NativeSceneSnapshotV4` (that format's `maxRoots: 256`
 * / `maxNodes: 10_000` are a trust boundary sized for untrusted candidate
 * payloads, and `buildBenchScene`'s flat grids blow both by design — see
 * task-9-report.md for the measured numbers).
 */
interface StoredSceneSnapshot {
  readonly workspaceId: string;
  readonly revision: string;
  readonly update: string;
}

function readStoredSnapshot(sceneId: string): WorkspaceDocumentSnapshot {
  const filePath = resolve(SCENES_DIR, `${sceneId}.snapshot.json`);
  const raw = readFileSync(filePath, 'utf8');
  const stored = JSON.parse(raw) as StoredSceneSnapshot;
  return {
    workspaceId: stored.workspaceId,
    revision: stored.revision,
    update: new Uint8Array(Buffer.from(stored.update, 'base64')),
  };
}

/**
 * Hydrate a committed scene snapshot
 * (`testing/perf/scenes/<sceneId>.snapshot.json`) into the FIRST page of an
 * already-open `WorkspaceDoc`.
 *
 * Reconstructs the snapshot into an ISOLATED reader document
 * (`WorkspaceDoc.createEphemeralFromSnapshot`) rather than merging the raw
 * update straight into `doc`:
 *
 *  - `doc` already has its own bootstrapped page by the time any caller can
 *    reach it (the harness's `bootEditor` opens it before this runs). The
 *    snapshot's OWN Yjs `pages` entry has a different page id than that
 *    bootstrap page, so applying the raw update directly onto `doc.ydoc`
 *    would leave TWO competing page entries with no defined merge-order
 *    guarantee over which one `getPages()[0]` returns. Replaying nodes into
 *    `doc`'s EXISTING first page instead makes `getPages()[0]` unambiguous —
 *    it was already the only page, and stays the only page.
 *  - the reader document's own Yjs client id is whatever
 *    `createEphemeralFromSnapshot` happens to assign it (uncontrolled — see
 *    below); since this function only READS from that document and never
 *    writes to it, that id is never observed by anything that reaches `doc`.
 *
 * Every node this function inserts goes through `doc`'s own
 * `SceneGraph.addNode`, so every new Yjs item this produces is created under
 * `doc.ydoc`'s OWN client id — whichever one the CALLER pinned when it
 * created `doc` (the perf harness pins `clientId: 1`; see
 * `src/boot/bootEditor.ts`). That is also why `createEphemeralFromSnapshot`
 * is used unmodified rather than given a `clientId` parameter the way
 * `createEphemeral` has one: the reader document above is never written to
 * after construction, so its client id has no path to affect anything
 * downstream, including every gesture-driven write the harness performs
 * after this function returns.
 */
export async function loadScene(
  doc: WorkspaceDoc,
  sceneId: string,
): Promise<void> {
  const snapshot = readStoredSnapshot(sceneId);
  const reader = await WorkspaceDoc.createEphemeralFromSnapshot(snapshot);
  try {
    const sourcePage = reader.getPages()[0];
    const targetPage = doc.getPages()[0];
    if (!sourcePage || !targetPage) {
      throw new Error(
        `loadScene("${sceneId}"): missing source or target page`,
      );
    }
    const sourceGraph = sourcePage.sceneGraph;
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
  } finally {
    await reader.destroy();
  }
}
