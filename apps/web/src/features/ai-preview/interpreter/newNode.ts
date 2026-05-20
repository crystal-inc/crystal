import * as engine from '@repo/engine';
import type { Operation } from '@repo/ai/bridge';
import type { SceneGraphLike } from '@repo/engine';
import type { DraftScene } from '../DraftScene';

export function applyInsertNode(op: Extract<Operation, { kind: 'insertNode' }>, draft: DraftScene, scene: SceneGraphLike): void {
  const input = op.input.node as { type: engine.NodeType; components?: Partial<engine.NodeComponents> };
  const init = (input.components ?? {}) as Parameters<typeof engine.createNode>[1];
  const node: engine.BaseNode = { ...engine.createNode(input.type, init), parentId: op.input.parentId };
  const parentIsReal = op.input.parentId !== null && scene.getNode(op.input.parentId) !== undefined;
  draft.addDraftNode({ kind: 'draft-node', node, parentIsReal });
}

export function applyAddVariant(op: Extract<Operation, { kind: 'addVariant' }>, draft: DraftScene, scene: SceneGraphLike): void {
  const set = scene.getNode(op.input.setId);
  if (!set || !set.components.componentSet) return;
  const defaultId = set.components.componentSet.defaultVariantId;
  const source = scene.getNode(defaultId);
  if (!source) return;
  const clones = engine.deepCloneSubtree(scene, defaultId);
  if (clones.length === 0) return;
  // Reparent root clone to the set; engine.deepCloneSubtree already sets root parentId=null
  clones[0] = { ...clones[0], parentId: op.input.setId };
  for (const c of clones) draft.addDraftNode({ kind: 'draft-node', node: c, parentIsReal: c.parentId === op.input.setId });
}

export function applyCreateInstance(op: Extract<Operation, { kind: 'createInstance' }>, draft: DraftScene, _scene: SceneGraphLike): void {
  const node = engine.createNode('frame', {
    transform: { x: op.input.position.x, y: op.input.position.y },
    instance: { mainComponentId: op.input.componentSetId, activeVariantId: op.input.variantId ?? op.input.componentSetId },
  });
  draft.addDraftNode({ kind: 'draft-node', node, parentIsReal: false });
}

export function applyCreateComponent(op: Extract<Operation, { kind: 'createComponent' }>, draft: DraftScene, _scene: SceneGraphLike): void {
  // Create a draft componentSet node; reparent the source nodes virtually into it.
  const set = engine.createNode('frame', {});
  const setNode: engine.BaseNode = {
    ...set,
    name: 'Component',
    components: { ...set.components, componentSet: { defaultVariantId: op.input.nodeIds[0] } },
  };
  draft.addDraftNode({ kind: 'draft-node', node: setNode, parentIsReal: false });
  for (const id of op.input.nodeIds) draft.setVirtualParent(id, setNode.id);
}
