import {
  buildSelectionBenchScene,
  type SelectionBenchSelection,
} from '@repo/product/bench/selection';
import { SELECTION_SCENES } from './selectionScenes';
import type { SceneGraph } from '@repo/engine/scene';
import { buildBenchScene, buildMixed } from '@repo/product/bench';

export interface SceneCatalogEntry {
  /** `SCENE_MANIFEST` key — named for the scene's ACTUAL total node count, not the grid-cell
   *  count `buildMixed` takes as input (~5% of cells become a 10-child frame). */
  readonly id: string;
  readonly build: (graph: SceneGraph) => void | SelectionBenchSelection;
}

/**
 * The one place a scene id maps to how it is built — both `cli/generateScenes.ts` (bless
 * time) and `generateScene.ts` (load time) build through this catalog. Roughly an order apart
 * end to end (~10x smallest to largest) so a scaling gate has separated points, the original three
 * reusing the SAME `buildBenchScene`/`buildMixed` grid generator rather than a second copy.
 */
export const SCENE_CATALOG: readonly SceneCatalogEntry[] = [
  { id: 'mixed-1506', build: (g) => buildBenchScene(g, 'mixed-1k') },
  { id: 'mixed-4506', build: (g) => buildMixed(g, 3000) },
  { id: 'mixed-15006', build: (g) => buildBenchScene(g, 'mixed-10k') },
  ...SELECTION_SCENES.map((scene) => ({
    id: scene.id,
    build: (graph: SceneGraph) =>
      buildSelectionBenchScene(graph, scene.profile, scene.nodeCount),
  })),
];
