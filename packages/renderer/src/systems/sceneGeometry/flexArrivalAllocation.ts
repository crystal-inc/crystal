import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  resolveFlexLayout,
} from '@repo/engine/layout';
import { flexAllocationIsKnown } from '../../core/arrivalStaging/ArrivalStaging';
import type { GeometryReadView } from './types';

/**
 * The cross extent a Flex parent allocates to a Fill child, solved as the
 * ordinary projection solves the parent, or `null` when the child does not
 * fill its parent's cross axis. A landing settles its subtree within that
 * extent off-screen, so revealing it re-lays the parent and nothing under the
 * child. An admitted flow child has a fixed parent cross size and no wrap or
 * baseline alignment, so the cross extent is identical with the child alone.
 */
export function flexArrivalAllocation(
  read: GeometryReadView,
  childId: string,
): { readonly width: number } | { readonly height: number } | null {
  const child = read.getNode(childId);
  const parentId = read.getParentId(childId);
  const parent = parentId ? read.getNode(parentId) : undefined;
  const flex = parent?.components.children?.flexLayout;
  if (
    !child || !parent || !flex || !flexAllocationIsKnown(parent, child) ||
    child.components.layoutChild?.participation === 'absolute'
  ) return null;
  const cross = flex.direction === 'horizontal' ? 'vertical' : 'horizontal';
  if (child.components.layoutChild?.sizing[cross] !== 'fill') return null;
  const grandparentId = read.getParentId(parent.id);
  const authored = createRuntimeFlexState(
    parent,
    [child],
    { surface: 'native-scene', revision: 'crystal-flex-1' },
    true,
    new Map(),
    grandparentId
      ? (read.getNode(grandparentId)?.components.children?.flexLayout ?? null)
      : null,
  );
  if (!authored) return null;
  const canonical = canonicalizeFlexState(authored);
  if (canonical.diagnostics.length > 0 || canonical.truncatedDiagnosticCount > 0)
    return null;
  const box = resolveFlexLayout(canonical.state).items.get(childId);
  if (!box) return null;
  return cross === 'horizontal' ? { width: box.width } : { height: box.height };
}
