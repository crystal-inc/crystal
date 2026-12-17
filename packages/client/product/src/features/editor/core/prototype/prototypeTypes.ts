import {
  hasComponent,
  type BaseNode,
  type PrototypeComponent,
} from '@repo/engine/nodes';
import { materializeInstancePropertyOverrides } from '@repo/engine/scene';

/**
 * What the player and the editor read of a page: node VALUES and the root
 * order. Any `SceneGraphLike` satisfies it; the player never writes through it.
 * The prototype contract itself (interactions, actions, transitions) is the
 * engine's, imported from `@repo/engine/nodes`.
 */
export interface PrototypeScene {
  getNode(id: string): BaseNode | undefined;
  getChildIds(parentId: string | null): readonly string[];
}

/**
 * The prototype a node carries — what the player runs, the canvas draws and
 * an edit starts from. An INSTANCE's own prototype is an instance override at
 * its root (that is where an edit of an instance writes), so it is read
 * through the engine's root override materialization; a component's
 * interactions are not inherited by its instances. Every other node reads its
 * component.
 */
export function prototypeOf(
  node: BaseNode | undefined,
): PrototypeComponent | undefined {
  if (!node) return undefined;
  const overrides = node.components.instanceOverrides?.properties;
  if (!overrides?.length || !hasComponent(node, 'instance'))
    return node.components.prototype;
  return materializeInstancePropertyOverrides(node, [], overrides).components
    .prototype;
}

/**
 * A SCREEN is a top-level frame (the contract's definition): what a flow
 * starts on, what a navigate or an overlay shows. A section or a shape at the
 * root is not one: nothing navigates to it. The one statement of the rule for
 * the player, the canvas overlay and the prototype operations.
 */
export function isPrototypeScreen(node: BaseNode | undefined): boolean {
  return node !== undefined && node.parentId === null && node.type === 'frame';
}

/** The top-level node `id` sits under (itself when it is one), or null. */
export function rootOf(scene: PrototypeScene, id: string): string | null {
  let node = scene.getNode(id);
  // A parent link merged into a cycle must not hang the walk: the graph
  // projects cycles away, but a bare scene of values might not.
  const seen = new Set<string>();
  while (node && !seen.has(node.id)) {
    if (node.parentId === null) return node.id;
    seen.add(node.id);
    node = scene.getNode(node.parentId);
  }
  return null;
}
