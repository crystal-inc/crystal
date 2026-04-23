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
    const fill = fills.find((f) => f.referenceId === target.fillKey);
    if (!fill) {
      // No fill with that referenceId — assign it to the first fill without one,
      // or to the first fill if all have referenceIds already
      const candidate = fills.find((f) => !f.referenceId) ?? fills[0];
      if (candidate && !candidate.referenceId) {
        candidate.referenceId = target.fillKey || generateId();
        graph.updateComponent(nodeId, 'fills', { fills: [...fills] });
      }
    }
    return;
  }

  if (target.kind === 'stroke' && hasComponent(node, 'strokes')) {
    const strokes = node.components.strokes.strokes;
    const stroke = strokes.find((s) => s.referenceId === target.strokeKey);
    if (!stroke) {
      const candidate = strokes.find((s) => !s.referenceId) ?? strokes[0];
      if (candidate && !candidate.referenceId) {
        candidate.referenceId = target.strokeKey || generateId();
        graph.updateComponent(nodeId, 'strokes', { strokes: [...strokes] });
      }
    }
    return;
  }

  if (target.kind === 'effect' && hasComponent(node, 'effects')) {
    const effects = node.components.effects.effects;
    const effect = effects.find((e) => e.referenceId === target.effectKey);
    if (!effect) {
      const candidate = effects.find((e) => !e.referenceId) ?? effects[0];
      if (candidate && !candidate.referenceId) {
        candidate.referenceId = target.effectKey || generateId();
        graph.updateComponent(nodeId, 'effects', { effects: [...effects] });
      }
    }
  }
}
