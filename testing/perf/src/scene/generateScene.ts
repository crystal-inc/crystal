import { WorkspaceDoc, type WorkspacePage } from '@repo/workspace';
import { withPinnedNonDeterminism } from '../env/withPinnedNonDeterminism';
import { SCENE_CATALOG } from './sceneCatalog';

/**
 * Same pin `bootEditor` gives every document `loadScene` hydrates a scene
 * into. Not required for correctness — nothing downstream ever writes using
 * THIS document's client id, only reads its nodes (see `loadScene.ts`'s doc
 * comment) — but keeping the two pins equal means a hash diff between two
 * ordinary blesses is never explained by "different constant," only by an
 * actual scene change.
 */
const GENERATOR_CLIENT_ID = 1;

export interface GeneratedScene {
  /** The generation document. CALLER OWNS its lifecycle — `generateScene`
   *  does not destroy it, because `loadScene`'s cache keeps it alive across
   *  multiple loads within one process (its nodes, including any live text
   *  `Y.XmlFragment`, must stay attached to a live `Y.Doc` for as long as
   *  they might still be read). `cli/generateScenes.ts`, which never reuses
   *  a generated scene, destroys it immediately after hashing. */
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly nodeCount: number;
  /** Raw `WorkspaceDoc.captureSnapshot()` bytes — the sha256 pre-image
   *  `sceneManifest.ts` pins one hash of per scene id. */
  readonly update: Uint8Array;
}

/**
 * Build one scene fresh, through the exact same pinned path both
 * `cli/generateScenes.ts` (bless time) and `loadScene.ts` (load time) need.
 * The one function that constructs a scene, so there is exactly one
 * generation path for both consumers to (potentially) drift apart from.
 */
export async function generateScene(sceneId: string): Promise<GeneratedScene> {
  const spec = SCENE_CATALOG.find((entry) => entry.id === sceneId);
  if (!spec) {
    throw new Error(
      `generateScene: unknown scene id "${sceneId}" — known: ${SCENE_CATALOG.map((entry) => entry.id).join(', ')}`,
    );
  }

  const doc = await withPinnedNonDeterminism(() =>
    WorkspaceDoc.createEphemeral({
      workspaceId: `perf-scene-${spec.id}`,
      workspaceName: spec.id,
      clientId: GENERATOR_CLIENT_ID,
    }),
  );
  const page = doc.getPages()[0]!;
  await withPinnedNonDeterminism(() =>
    doc.atomic('Generate scene', () => spec.build(page.sceneGraph)),
  );

  return {
    doc,
    page,
    nodeCount: page.sceneGraph.getAllNodes().size,
    update: doc.captureSnapshot().update,
  };
}
