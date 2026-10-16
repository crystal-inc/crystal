import { expectTypeOf } from 'vitest';
import { createNode, cloneNode, hasComponent } from '../../src/nodes';
import type { BaseNode, SceneNodeSnapshot } from '../../src/nodes';
import type { SceneGraph } from '../../src/scene/SceneGraph';
import type { SceneGraphLike } from '../../src/scene/SceneGraphLike';
import type { NodePlacement } from '../../src/scene/nodePlacement';
import type { PreparedContainerWrapRead } from '../../src/operations';

expectTypeOf<ReturnType<SceneGraph['getNode']>>().toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();
expectTypeOf<ReturnType<SceneGraphLike['getNodeLive']>>().toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();
expectTypeOf<ReturnType<typeof createNode>>().toEqualTypeOf<BaseNode>();
expectTypeOf<ReturnType<typeof cloneNode>>().toEqualTypeOf<BaseNode>();
expectTypeOf<ReturnType<PreparedContainerWrapRead['getNode']>>().toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();

// Compiled but never invoked: scene edits must use operations, while drafts
// remain writable without an assertion or a runtime snapshot mutation.
function readAndDraftContracts(
  graph: SceneGraph,
  reader: SceneGraphLike,
): void {
  const node = graph.getNode('node');
  const live = reader.getNodeLive('node');
  const placement: NodePlacement | undefined = graph.getNodePlacement('node');
  if (node) {
    // @ts-expect-error current scene geometry is readonly
    node.components.transform.x = 1;
    // @ts-expect-error component replacement is an editor operation
    node.components.transform = { ...node.components.transform, x: 1 };
    // @ts-expect-error current parentage is readonly
    node.parentId = 'other';
    // @ts-expect-error visible is part of the immutable scene read value
    node.components.appearance.visible = false;
    if (node.components.children?.flexLayout) {
      // @ts-expect-error nested current layout values are readonly
      node.components.children.flexLayout.padding.left = 12;
    }
    if (node.components.layoutChild) {
      // @ts-expect-error nested current item bounds are readonly
      node.components.layoutChild.bounds.horizontal.min = 12;
    }
    if (hasComponent(node, 'children')) {
      // @ts-expect-error presence narrowing preserves readonly scene geometry
      node.components.transform.x = 1;
      // @ts-expect-error presence narrowing preserves readonly component slots
      node.components.children = { clipContent: true };
    }
    const draft = cloneNode(node, 'independent');
    draft.components.transform.x = 1;
    draft.parentId = 'other';
  }
  if (live) {
    // @ts-expect-error preceding-write snapshots are also readonly
    live.components.transform.width = 12;
  }
  if (placement) {
    // @ts-expect-error placement cannot mutate current scene geometry
    placement.transform.y = 1;
  }
  const draft = createNode('frame');
  draft.components.transform.width = 12;
  draft.components.children = { clipContent: true };
  if (hasComponent(draft, 'children')) {
    draft.components.transform.width = 24;
    draft.components.children.clipContent = false;
  }
}

void readAndDraftContracts;
