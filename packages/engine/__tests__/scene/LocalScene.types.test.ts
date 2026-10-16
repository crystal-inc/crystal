import { expectTypeOf } from 'vitest';
import { cloneNode, createNode, hasComponent } from '../../src/nodes';
import type { SceneNodeSnapshot } from '../../src/nodes';
import type { LocalScene } from '../../src/scene/LocalScene';
import type {
  LocalSceneChildEntry,
  LocalSceneView,
  OwnedLocalScene,
} from '../../src/scene/LocalSceneView';

expectTypeOf<ReturnType<LocalScene['getNodeLive']>>().toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();
expectTypeOf<ReturnType<LocalSceneView['getEffectiveNode']>>().toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();
expectTypeOf<ReturnType<OwnedLocalScene['getEffectiveNode']>>().toEqualTypeOf<
  SceneNodeSnapshot | undefined
>();
expectTypeOf<LocalSceneChildEntry['node']>().toEqualTypeOf<SceneNodeSnapshot>();

function readonlyReadsAndOwnedUpdates(
  scene: LocalSceneView,
  owner: OwnedLocalScene,
): void {
  const read = scene.getEffectiveNode('ghost');
  if (read) {
    // @ts-expect-error effective geometry changes through the owner's operations
    read.components.transform.x = 12;
    // @ts-expect-error effective parentage changes through reparent
    read.parentId = 'parent';
    if (hasComponent(read, 'children') && read.components.children.flexLayout) {
      // @ts-expect-error presence narrowing retains nested readonly layout
      read.components.children.flexLayout.padding.left = 12;
    }
    const draft = cloneNode(read, 'variant');
    draft.components.transform.x = 12;
    owner.addGhost(draft, null);
  }
  const draft = createNode('rect');
  draft.components.transform.x = 24;
  owner.addGhost(draft, null);
  owner.overrideNode(draft.id, { transform: { x: 36 } });
}

void readonlyReadsAndOwnedUpdates;
