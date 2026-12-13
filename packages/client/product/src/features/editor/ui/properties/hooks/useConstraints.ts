import { useMemo } from 'react';
import type { ConstraintValue } from '@repo/engine/nodes';
import {
  constraintFrameOf,
  hasAutoLayout,
  resolveNodeConstraints,
} from '@repo/engine/layout';
import { useSceneNodes } from '@/features/editor/core/hooks/useCanvasSceneNodes';
import { useSceneActions } from '@/features/editor/core/hooks/useScene';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import type { WithMixed } from '@/features/editor/core/utils/mixed';
import type { ResolvedSceneTarget } from '@repo/engine/scene';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { useEditSelection } from './useEditSelection';
import { PROPERTY_TARGET } from '../propertyTargets';

/**
 * Reactive constraint bindings for a selection.
 *
 * `canConstrain` self-gates the section: constraints only apply to a node a
 * resizable container reflows (its parent, or the frame around its groups). An auto-layout parent exposes constraints
 * only for absolute children because flow positions remain solver-owned.
 * Reactive on both the child's `constraints` component AND the
 * parent's current Flex configuration (toggling it flips the gate
 * without a re-selection). Writes fan out to every id through `setConstraints`.
 */
export function useConstraints(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);

  // Subscribe to the ancestors up to the constraining frame, so a parent's
  // layout toggle or a group's turn re-derives the gate without a re-selection.
  const { getAncestors } = useSceneActions();
  const ancestorIds = useMemo(
    () =>
      Array.from(
        new Set(nodes.flatMap((n) => getAncestors(n.id).map((a) => a.id))),
      ),
    [nodes, getAncestors],
  );
  const ancestors = useSceneNodes(ancestorIds);
  const ancestorById = useMemo(
    () => new Map(ancestors.map((a) => [a.id, a])),
    [ancestors],
  );
  const getNode = (id: string) => ancestorById.get(id);

  // A node is constrainable only when EVERY selected node is reflowed by a
  // resizable container that CONSTRAINS its children: its parent frame, or
  // through groups passing constraints through, the frame around them (a root
  // node has no resizing parent to pin against). A section leaves its
  // children put and a turned group resizes as one unit
  // (`constraintFrameOf` answers null), so they show no Constraints section.
  const canConstrain =
    nodes.length > 0 &&
    nodes.every((n) => {
      const found = constraintFrameOf(n, getNode);
      return (
        found !== null &&
        (!hasAutoLayout(found.frame) ||
          found.child.components.layoutChild?.participation === 'absolute')
      );
    });

  // A child that sets none shows the constraints its group passes it.
  const horizontal: WithMixed<ConstraintValue> | undefined = read(
    (n) => resolveNodeConstraints(n, getNode).horizontal,
  );
  const vertical: WithMixed<ConstraintValue> | undefined = read(
    (n) => resolveNodeConstraints(n, getNode).vertical,
  );

  // A node that inherits its group's constraints keeps the other axis it
  // showed: the first edit writes both, so the node then carries its own.
  const setAxis = (axis: 'horizontal' | 'vertical', value: ConstraintValue) =>
    edit('Update constraints', ({ target, node }) => {
      const intents = [
        createSetPropertyIntent(target, PROPERTY_TARGET.constraints[axis], value),
      ];
      if (!node.components.constraints) {
        const other = axis === 'horizontal' ? 'vertical' : 'horizontal';
        intents.push(
          createSetPropertyIntent(
            target,
            PROPERTY_TARGET.constraints[other],
            resolveNodeConstraints(node, getNode)[other],
          ),
        );
      }
      return intents;
    });

  return {
    canConstrain,
    horizontal,
    vertical,
    setHorizontal: (value: ConstraintValue) => setAxis('horizontal', value),
    setVertical: (value: ConstraintValue) => setAxis('vertical', value),
  };
}
