import { useMemo } from 'react';
import { getParentingConfig, type ConstraintValue } from '@repo/engine/nodes';
import { getNodeConstraints, hasAutoLayout } from '@repo/engine/layout';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { setConstraints } from '@/features/editor/core/operations/setConstraints';
import { reportOpFailure } from '@/features/editor/core/operations/reportOpFailure';
import type { WithMixed } from '@/features/editor/core/utils/mixed';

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
export function useConstraints(ids: readonly string[]) {
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  // Subscribe to the parents so a parent's layout toggle re-derives the gate.
  const parentIds = useMemo(
    () =>
      Array.from(
        new Set(nodes.map((n) => n.parentId).filter((p): p is string => p !== null)),
      ),
    [nodes],
  );
  const parents = useSceneNodes(parentIds);
  const parentById = useMemo(() => new Map(parents.map((p) => [p.id, p])), [parents]);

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
      return parenting.acceptsChildren && parenting.constrainsChildren && !hasAutoLayout(parent);
    });

  const horizontal: WithMixed<ConstraintValue> | undefined = read((n) => getNodeConstraints(n).horizontal);
  const vertical: WithMixed<ConstraintValue> | undefined = read((n) => getNodeConstraints(n).vertical);

  return {
    canConstrain,
    horizontal,
    vertical,
    setHorizontal: (v: ConstraintValue) => {
      reportOpFailure(setConstraints({ nodeIds: ids, patch: { horizontal: v } }), 'Update constraints');
    },
    setVertical: (v: ConstraintValue) => {
      reportOpFailure(setConstraints({ nodeIds: ids, patch: { vertical: v } }), 'Update constraints');
    },
  };
}
