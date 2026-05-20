import * as engine from '@repo/engine';
import type { Operation } from '@repo/ai/bridge';
import type { SceneGraphLike } from '@repo/engine';
import type { DraftScene } from '../DraftScene';

export function applyMoveNode(op: Extract<Operation, { kind: 'moveNode' }>, draft: DraftScene, _scene: SceneGraphLike): void {
  draft.setVirtualParent(op.input.nodeId, op.input.newParentId);
}

export function applyWrapInContainer(op: Extract<Operation, { kind: 'wrapInContainer' }>, draft: DraftScene, scene: SceneGraphLike): void {
  const type = op.input.type ?? 'frame';
  // Build a draft container sized to the bbox of the targets.
  const targets = op.input.nodeIds.map((id) => scene.getNode(id)).filter((n): n is engine.BaseNode => n !== undefined);
  const bbox = bboxOf(targets);
  const container = engine.createNode(type, { transform: bbox });
  draft.addDraftNode({ kind: 'draft-node', node: container, parentIsReal: false });
  for (const id of op.input.nodeIds) draft.setVirtualParent(id, container.id);
}

export function applyDetachInstance(op: Extract<Operation, { kind: 'detachInstance' }>, draft: DraftScene, _scene: SceneGraphLike): void {
  // Minimal visual difference in v1: record a transform-override (zero patch) as a marker.
  draft.addOverride({ kind: 'transform-override', nodeId: op.input.instanceId, patch: {} });
}

function bboxOf(nodes: readonly engine.BaseNode[]): Partial<engine.TransformComponent> {
  if (nodes.length === 0) return { x: 0, y: 0, width: 100, height: 100 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of nodes) {
    const t = n.components.transform;
    if (t.x < minX) minX = t.x;
    if (t.y < minY) minY = t.y;
    if (t.x + t.width > maxX) maxX = t.x + t.width;
    if (t.y + t.height > maxY) maxY = t.y + t.height;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
