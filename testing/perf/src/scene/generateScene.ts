import type { SelectionBenchSelection } from '@repo/product/bench/selection';
import { WorkspaceDoc, type WorkspacePage } from '@repo/workspace';
import { withPinnedNonDeterminism } from '../env/withPinnedNonDeterminism';
import { SCENE_CATALOG } from './sceneCatalog';

/**
 * Same pin `bootEditor` gives every document. Not required for correctness — nothing
 * downstream writes using THIS document's client id — but keeping the two equal means a hash
 * diff between two ordinary blesses is never explained by "different constant."
 */
const GENERATOR_CLIENT_ID = 1;

export interface GeneratedScene {
  /** The generation document. CALLER OWNS its lifecycle — `generateScene` does not destroy
   *  it, since `loadScene`'s cache keeps it alive across multiple loads in one process. */
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly nodeCount: number;
  readonly selection?: SelectionBenchSelection;
  /** Raw `WorkspaceDoc.captureSnapshot()` bytes — the sha256 pre-image `sceneManifest.ts`
   *  pins per scene id. */
  readonly update: Uint8Array;
}

/** Builds one scene fresh, through the exact same pinned path both `cli/generateScenes.ts`
 *  (bless time) and `loadScene.ts` (load time) use — one generation path, not two to drift. */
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
  const selection = await withPinnedNonDeterminism(() =>
    doc.atomic('Generate scene', () =>
      spec.build(page.sceneGraph, doc.programs),
    ),
  );

  return {
    doc,
    page,
    nodeCount: page.sceneGraph.getAllNodes().size,
    ...(selection ? { selection } : {}),
    update: doc.captureSnapshot().update,
  };
}
