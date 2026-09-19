import type { SceneGraph } from '@repo/engine/scene';
import { buildBenchScene, buildMixed } from '@repo/product/bench';

export interface SceneCatalogEntry {
  /** `SCENE_MANIFEST` key — named for the scene's ACTUAL total node count
   *  (see `sceneManifest.ts`), not the grid-cell count `buildMixed` takes as
   *  input. ~5% of cells become a 10-child frame, so total nodes run ~1.5x
   *  cells. */
  readonly id: string;
  readonly build: (graph: SceneGraph) => void;
}

/**
 * The one place a scene id maps to how it is built. Both
 * `cli/generateScenes.ts` (bless time) and `generateScene.ts` (load time)
 * build through this catalog, so there is exactly one "how a scene is built"
 * rather than a bless-time and a load-time copy that could drift.
 *
 * Roughly an order apart end to end (smallest → largest ≈ 10x) so a later
 * scaling gate has separated points, reusing `buildBenchScene`'s own
 * `mixed-1k` (1,000 cells) and `mixed-10k` (10,000 cells) catalog entries at
 * the ends and `buildMixed`'s exported general form at 3,000 cells for the
 * middle point — the SAME grid generator all three sizes already use, not a
 * second implementation that merely resembles it.
 */
export const SCENE_CATALOG: readonly SceneCatalogEntry[] = [
  { id: 'mixed-1506', build: (g) => buildBenchScene(g, 'mixed-1k') },
  { id: 'mixed-4506', build: (g) => buildMixed(g, 3000) },
  { id: 'mixed-15006', build: (g) => buildBenchScene(g, 'mixed-10k') },
];
