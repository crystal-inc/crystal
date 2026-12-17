import type { SceneGraphLike } from '@repo/engine/scene';
import { isPrototypeScreen } from '@/features/editor/core/prototype/prototypeTypes';

export interface PrototypeScreen {
  readonly id: string;
  readonly name: string;
}

/** The page's screens, in page order. */
export function listPrototypeScreens(
  graph: SceneGraphLike,
): readonly PrototypeScreen[] {
  return graph.getRootIds().flatMap((id) => {
    const node = graph.getNode(id);
    return isPrototypeScreen(node) ? [{ id, name: node!.name }] : [];
  });
}
