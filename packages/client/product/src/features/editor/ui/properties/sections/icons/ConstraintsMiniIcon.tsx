import type { ConstraintValue } from '@repo/engine/nodes';
import { constraintEdgeStates } from '../constraintEdgeStates';
import { ConstraintsGlyph } from './ConstraintsGlyph';

/**
 * Live miniature of the constraints control for the Position-header toggle — the
 * SAME crossing-arms glyph the big interactive widget draws, at icon size.
 * Reflects the selection's current horizontal / vertical constraints and updates
 * as they change; edge-active state comes from the shared `constraintEdgeStates`,
 * so the toggle glyph can never disagree with the widget below it.
 */
export function ConstraintsMiniIcon({
  horizontal,
  vertical,
  size = 13,
}: {
  horizontal: ConstraintValue | undefined;
  vertical: ConstraintValue | undefined;
  size?: number;
}) {
  return (
    <ConstraintsGlyph
      {...constraintEdgeStates(horizontal, vertical)}
      size={size}
    />
  );
}
