import type { SceneGraphLike } from '@repo/engine/scene';
import type { BindingTarget } from '@repo/engine/variables';
import { bindingTargetKey, expectedTypeForTarget } from '@repo/engine/variables';
import { hasComponent, generateId } from '@repo/engine/nodes';
import type { VariableBinding } from '@repo/engine/nodes';

/**
 * Bind a variable to a specific property of a node.
 *
 * For fill/stroke/effect targets, ensures the referenced item has a stable
 * `referenceId` (generates one lazily if missing).
 */
export function bindVariable(
  graph: SceneGraphLike,
  nodeId: string,
  target: BindingTarget,
  variablePath: string,
  subField?: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node) return;

  // Ensure fill/stroke/effect items have a referenceId matching the target key
  ensureReferenceId(graph, nodeId, target);

  const key = bindingTargetKey(target);
  const binding: VariableBinding = {
    variablePath,
    expectedType: expectedTypeForTarget(target),
    ...(subField !== undefined && { subField }),
  };

  const existing = hasComponent(node, 'variableBindings')
    ? node.components.variableBindings.bindings
    : {};

  graph.updateComponent(nodeId, 'variableBindings', {
    bindings: { ...existing, [key]: binding },
  });
}

/**
 * For fill/stroke/effect targets, ensure the referenced array item
 * has a `referenceId`. If it doesn't, generate one and write it back.
 */
function ensureReferenceId(
  graph: SceneGraphLike,
  nodeId: string,
  target: BindingTarget,
): void {
  const node = graph.getNode(nodeId);
  if (!node) return;

  if (target.kind === 'fill' && hasComponent(node, 'fills')) {
    const fills = node.components.fills.fills;
    if (fills.some((f) => f.referenceId === target.fillKey)) return;
    const candidateIdx = fills.findIndex((f) => !f.referenceId);
    const idx = candidateIdx >= 0 ? candidateIdx : 0;
    const candidate = fills[idx];
    if (candidate && !candidate.referenceId) {
      graph.updateCollectionItem(nodeId, 'fills', idx, {
        referenceId: target.fillKey || generateId(),
      });
    }
    return;
  }

  if (target.kind === 'stroke' && hasComponent(node, 'strokes')) {
    const strokes = node.components.strokes.strokes;
    if (strokes.some((s) => s.referenceId === target.strokeKey)) return;
    const candidateIdx = strokes.findIndex((s) => !s.referenceId);
    const idx = candidateIdx >= 0 ? candidateIdx : 0;
    const candidate = strokes[idx];
    if (candidate && !candidate.referenceId) {
      graph.updateCollectionItem(nodeId, 'strokes', idx, {
        referenceId: target.strokeKey || generateId(),
      });
    }
    return;
  }

  if (target.kind === 'effect' && hasComponent(node, 'effects')) {
    const effects = node.components.effects.effects;
    if (effects.some((e) => e.referenceId === target.effectKey)) return;
    const candidateIdx = effects.findIndex((e) => !e.referenceId);
    const idx = candidateIdx >= 0 ? candidateIdx : 0;
    const candidate = effects[idx];
    if (candidate && !candidate.referenceId) {
      graph.updateCollectionItem(nodeId, 'effects', idx, {
        referenceId: target.effectKey || generateId(),
      });
    }
  }
}
