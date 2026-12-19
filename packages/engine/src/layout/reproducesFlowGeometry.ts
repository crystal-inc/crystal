import type { BaseNode } from '../nodes/types';
import {
  canonicalizeFlexState,
  createAuthoredFlexState,
  isCurrentFlexFlowChild,
  resolveFlexLayout,
  type FlexGeometry,
  type FlexLayout,
} from './flex';

const EPSILON = 1e-6;
const PROVENANCE = { surface: 'snapshot-inference', revision: '1' };

function sameGeometry(
  left: Readonly<FlexGeometry>,
  right: Readonly<FlexGeometry>,
): boolean {
  return (
    (['x', 'y', 'width', 'height', 'rotation', 'skew'] as const).every(
      (field) => Math.abs((left[field] ?? 0) - (right[field] ?? 0)) <= EPSILON,
    ) && (left.flipHorizontal ?? false) === (right.flipHorizontal ?? false)
  );
}

/** An inferred arrangement is safe only when the real solver keeps every flow box. */
export function reproducesFlowGeometry(
  container: BaseNode,
  children: readonly BaseNode[],
  layout: FlexLayout,
): boolean {
  const proposedContainer = {
    ...container,
    components: {
      ...container.components,
      children: { ...container.components.children!, flexLayout: layout },
    },
  };
  const authored = createAuthoredFlexState(
    proposedContainer,
    children,
    PROVENANCE,
  );
  if (!authored) return false;
  const canonical = canonicalizeFlexState(authored);
  if (canonical.diagnostics.length || canonical.truncatedDiagnosticCount)
    return false;
  const resolved = resolveFlexLayout(canonical.state);
  if (
    resolved.diagnostics.length ||
    !sameGeometry(resolved.container, container.components.transform)
  )
    return false;
  for (const child of children) {
    const geometry = resolved.items.get(child.id);
    if (
      isCurrentFlexFlowChild(child) &&
      (!geometry || !sameGeometry(geometry, child.components.transform))
    )
      return false;
  }
  return true;
}
