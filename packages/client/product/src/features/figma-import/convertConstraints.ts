import type { ConstraintsComponent, ConstraintValue } from '@repo/engine/nodes';
import { readFigmaConstraint } from '@crystal/universal-plugin/vocabulary/figma';
import type { FigmaNodeChange } from './parseFigFile';
import type { PushWarning } from './importWarnings';

/**
 * Which Figma constraint enum means which is decided ONCE, in
 * `@crystal/universal-plugin/vocabulary/figma`, and read here and by the sync SDK's
 * figma converter — the same five-value model on both sides, so the two cannot
 * come to disagree about it.
 *
 * Map one axis; an unrecognised enum falls back to `min` AND reports the loss.
 */
function mapAxis(raw: string | undefined, axis: 'horizontal' | 'vertical', push?: PushWarning): ConstraintValue {
  if (raw === undefined) return 'min';
  const mapped = readFigmaConstraint(raw);
  if (mapped === undefined) {
    push?.('Constraints', `unsupported ${axis} constraint "${raw}" — fell back to ${axis === 'horizontal' ? 'left' : 'top'} (min)`);
    return 'min';
  }
  return mapped;
}

/**
 * Map a `.fig` node's constraints to the neutral `ConstraintsComponent`, or
 * `null` when both axes are the default `MIN` (the engine's `min/min` default —
 * no component needed, keeping the imported doc lean). An unknown enum is never
 * silently dropped: it falls back to `min` and pushes a lossy-report entry.
 */
export function convertConstraints(nc: FigmaNodeChange, push?: PushWarning): ConstraintsComponent | null {
  const { horizontalConstraint, verticalConstraint } = nc;
  if (horizontalConstraint === undefined && verticalConstraint === undefined) return null;

  const horizontal = mapAxis(horizontalConstraint, 'horizontal', push);
  const vertical = mapAxis(verticalConstraint, 'vertical', push);
  if (horizontal === 'min' && vertical === 'min') return null;
  return { horizontal, vertical };
}
