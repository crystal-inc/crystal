import type { SceneGraphLike } from '@repo/engine/scene';

/**
 * Each projected view's source graph. Keyed weakly by the view, so an entry
 * lives exactly as long as the view itself.
 */
const sources = new WeakMap<SceneGraphLike, SceneGraphLike>();

/** Record that `view` projects `source`. */
export function markProjectedScene(
  view: SceneGraphLike,
  source: SceneGraphLike,
): void {
  sources.set(view, source);
}

/**
 * The committed graph under a chain of projected views (LocalScene, Presence,
 * previews): box-gesture transport is encoded against it, so decoding must be
 * too, whichever view the reader holds.
 */
export function committedSceneGraph(graph: SceneGraphLike): SceneGraphLike {
  let current = graph;
  for (let next = sources.get(current); next; next = sources.get(current))
    current = next;
  return current;
}
