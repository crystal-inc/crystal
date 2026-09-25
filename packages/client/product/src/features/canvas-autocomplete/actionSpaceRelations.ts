import type { BaseNode } from '@repo/engine/nodes';
import {
  actionReferenceAvailable,
  type ActionHead,
  type ActionOption,
  type ActionSpaceInput,
} from './actionSpaceTypes';
import { compileScalarAction } from './actionSpaceUpdates';

type Axis = 'x' | 'y';
type Anchor = 'start' | 'center' | 'end';
type Relation =
  | { kind: 'align'; axis: Axis; anchor: Anchor; referenceId: string }
  | { kind: 'inset'; axis: Axis; anchor: 'start' | 'end'; referenceId: string }
  | {
      kind: 'gap';
      axis: Axis;
      referenceId: string;
      fromId: string;
      toId: string;
    };

const axisAligned = (node: BaseNode) =>
  !node.components.transform.rotation &&
  !node.components.transform.skew &&
  !node.components.transform.flipHorizontal;
const sizeFor = (axis: Axis) => (axis === 'x' ? 'width' : 'height');

/** Relationships live in a shared parent's coordinates, including rotated parents.
 * Never compare unrelated parent-local numbers as if they were world positions. */
function resolve(
  input: ActionSpaceInput,
  targetId: string,
  relation: Relation,
) {
  const graph = input.page.sceneGraph;
  const target = graph.getNode(targetId);
  const reference = graph.getNode(relation.referenceId);
  if (
    !target ||
    !reference ||
    target === reference ||
    !axisAligned(target) ||
    !actionReferenceAvailable(input, reference)
  )
    return null;
  const { axis } = relation;
  const size = sizeFor(axis);
  const t = target.components.transform;
  const r = reference.components.transform;
  const parentReference = target.parentId === reference.id;
  const siblingReference = target.parentId === reference.parentId;
  if (
    (!parentReference && !siblingReference) ||
    (!parentReference && !axisAligned(reference))
  )
    return null;
  const evidenceIds = [reference.id];
  let after: number;
  let description: string;
  let label: string;
  const name = `“${reference.name.slice(0, 60)}” [${reference.id.slice(0, 100)}]`;
  if (relation.kind === 'align') {
    const offset =
      relation.anchor === 'start' ? 0 : relation.anchor === 'center' ? 0.5 : 1;
    after = (parentReference ? 0 : r[axis]) + (r[size] - t[size]) * offset;
    description = `Align ${axis === 'x' ? 'horizontal' : 'vertical'} ${relation.anchor} to ${parentReference ? 'parent ' : ''}${name}`;
    label = `${relation.anchor === 'center' ? 'Center' : 'Align'} ${axis === 'x' ? 'horizontally' : 'vertically'} ${relation.anchor === 'center' ? 'with' : `at ${relation.anchor} of`} “${reference.name.slice(0, 60)}”`;
  } else if (relation.kind === 'inset') {
    const parent = target.parentId ? graph.getNode(target.parentId) : undefined;
    if (!siblingReference || !parent) return null;
    const inset =
      relation.anchor === 'start'
        ? r[axis]
        : parent.components.transform[size] - r[axis] - r[size];
    if (inset < 0) return null;
    after =
      relation.anchor === 'start'
        ? inset
        : parent.components.transform[size] - inset - t[size];
    evidenceIds.push(parent.id);
    description = `Match ${axis === 'x' ? (relation.anchor === 'start' ? 'left' : 'right') : relation.anchor === 'start' ? 'top' : 'bottom'} inset (${inset}px) of ${name} inside the shared parent`;
    label = `Match ${inset}px ${axis === 'x' ? 'horizontal' : 'vertical'} inset`;
  } else {
    const from = graph.getNode(relation.fromId),
      to = graph.getNode(relation.toId);
    if (
      !siblingReference ||
      !from ||
      !to ||
      from.id === targetId ||
      to.id === targetId ||
      from.parentId !== target.parentId ||
      to.parentId !== target.parentId ||
      ![from, to].every(
        (node) => axisAligned(node) && actionReferenceAvailable(input, node),
      )
    )
      return null;
    const gap =
      to.components.transform[axis] -
      from.components.transform[axis] -
      from.components.transform[size];
    if (gap < 0) return null;
    after = r[axis] + r[size] + gap;
    evidenceIds.push(from.id, to.id);
    description = `Place ${axis === 'x' ? 'right of' : 'below'} ${name}, preserving ${gap}px gap observed between “${from.name.slice(0, 40)}” [${from.id.slice(0, 80)}] and “${to.name.slice(0, 40)}” [${to.id.slice(0, 80)}]`;
    label = `Keep ${gap}px ${axis === 'x' ? 'horizontal' : 'vertical'} spacing after “${reference.name.slice(0, 60)}”`;
  }
  if (
    !Number.isFinite(after) ||
    Math.abs(after) > 1_000_000 ||
    Math.abs(after - t[axis]) < 0.001
  )
    return null;
  return { after, description, label, evidenceIds: [...new Set(evidenceIds)] };
}

export function relationActionHeads(
  input: ActionSpaceInput,
  targetId: string,
  references: readonly BaseNode[],
): ActionHead[] {
  const target = input.page.sceneGraph.getNode(targetId);
  if (!target) return [];
  const heads: ActionHead[] = [];
  for (const axis of ['x', 'y'] as const) {
    if (input.protectedProperties.has(`${targetId}:${axis}`)) continue;
    const options: ActionOption[] = [];
    const add = (relation: Relation) => {
      const resolved = resolve(input, targetId, relation);
      if (
        !resolved ||
        input.dismissed.has(`${targetId}:${axis}:${resolved.after}`)
      )
        return;
      options.push({
        id: `relation${options.length}`,
        description: `${resolved.description}; ${axis}: ${target.components.transform[axis]} → ${resolved.after}`,
        outcomeKey: `${axis}:${Math.round(resolved.after * 1000) / 1000}`,
        evidenceIds: resolved.evidenceIds,
        compile(id) {
          const current = resolve(input, targetId, relation);
          if (!current) return null;
          const candidate = compileScalarAction(
            input,
            targetId,
            axis,
            null,
            current.after,
            id,
          );
          return candidate
            ? {
                ...candidate,
                evidenceIds: current.evidenceIds,
                label: current.label,
                explanation: `Set ${axis} to ${current.after} from the geometric relationship`,
                description: `${current.description}; ${axis}: ${candidate.before} → ${current.after}`,
              }
            : null;
        },
      });
    };
    // Enumerate relationships rather than predict intent here. Jev chooses the
    // appropriate reference/anchor or none; width differences are preserved.
    for (const anchor of ['center', 'start', 'end'] as const)
      for (const reference of references)
        add({ kind: 'align', axis, anchor, referenceId: reference.id });
    for (const anchor of ['start', 'end'] as const)
      for (const reference of references)
        add({ kind: 'inset', axis, anchor, referenceId: reference.id });
    const siblings = references
      .filter(
        (node) =>
          node.id !== targetId &&
          node.parentId === target.parentId &&
          axisAligned(node),
      )
      .sort(
        (a, b) => a.components.transform[axis] - b.components.transform[axis],
      );
    // Adjacent measured gaps form evidence, not a decision that a row/list exists.
    // All are offered; no frequency or same-type threshold gates the model.
    for (let i = 1; i < siblings.length; i++) {
      const from = siblings[i - 1]!,
        to = siblings[i]!;
      add({
        kind: 'gap',
        axis,
        referenceId: to.id,
        fromId: from.id,
        toId: to.id,
      });
    }
    if (options.length)
      heads.push({ targetId, operation: `relate:${axis}`, options });
  }
  return heads;
}
