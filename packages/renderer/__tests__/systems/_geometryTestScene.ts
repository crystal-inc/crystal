import { LocalScene, type SceneGraphLike } from '@repo/engine/scene';

// Each fixture graph owns its effective view; weak keys release it with the test.
const scenes = new WeakMap<SceneGraphLike, LocalScene>();
export function geometryTestScene(graph: SceneGraphLike): LocalScene {
  let scene = scenes.get(graph);
  if (!scene) {
    scene = new LocalScene(graph);
    scenes.set(graph, scene);
  }
  return scene;
}
