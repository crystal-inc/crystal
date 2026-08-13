import { useMemo } from 'react';
import { getParentingConfig, type ConstraintValue } from '@repo/engine/nodes';
import { getNodeConstraints, hasAutoLayout } from '@repo/engine/layout';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { WithMixed } from '@/features/editor/core/utils/mixed';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { useEditSelection } from './useEditSelection';
import { PROPERTY_TARGET } from '../propertyTargets';

/**
 * Reactive constraint bindings for a selection.
 *
 * `canConstrain` self-gates the section: constraints only apply to a child whose
 * parent is a resizable, NON-auto-layout container (mutual exclusivity — an
 * auto-layout parent owns its children's transforms, so it shows Layout-child
 * controls instead). Reactive on both the child's `constraints` component AND the
 * parent's `children.layout` (toggling auto-layout on the parent flips the gate
 * without a re-selection). Writes fan out to every id through `setConstraints`.
 */
export function useConstraints(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);

  // Subscribe to the parents so a parent's layout toggle re-derives the gate.
  const parentIds = useMemo(
    () =>
      Array.from(
        new Set(
          nodes.map((n) => n.parentId).filter((p): p is string => p !== null),
        ),
      ),
    [nodes],
  );
  const parents = useSceneNodes(parentIds);
  const parentById = useMemo(
    () => new Map(parents.map((p) => [p.id, p])),
    [parents],
  );

  // A node is constrainable only when EVERY selected node's parent is a
  // resizable, non-auto-layout container that CONSTRAINS its children (frame /
  // section at root excluded — a root node has no resizing parent to pin
  // against). A group parent scales its children instead of pinning them
  // (`constrainsChildren === false`), so a group's child shows no Constraints
  // section.
  const canConstrain =
    nodes.length > 0 &&
    nodes.every((n) => {
      if (!n.parentId) return false;
      const parent = parentById.get(n.parentId);
      if (!parent) return false;
      const parenting = getParentingConfig(parent);
      return (
        parenting.acceptsChildren &&
        parenting.constrainsChildren &&
        !hasAutoLayout(parent)
      );
    });

  const horizontal: WithMixed<ConstraintValue> | undefined = read(
    (n) => getNodeConstraints(n).horizontal,
  );
  const vertical: WithMixed<ConstraintValue> | undefined = read(
    (n) => getNodeConstraints(n).vertical,
  );

  return {
    canConstrain,
    horizontal,
    vertical,
    setHorizontal: (value: ConstraintValue) =>
      edit('Update constraints', ({ target }) =>
        createSetPropertyIntent(
          target,
          PROPERTY_TARGET.constraints.horizontal,
          value,
        ),
      ),
    setVertical: (value: ConstraintValue) =>
      edit('Update constraints', ({ target }) =>
        createSetPropertyIntent(
          target,
          PROPERTY_TARGET.constraints.vertical,
          value,
        ),
      ),
  };
}
