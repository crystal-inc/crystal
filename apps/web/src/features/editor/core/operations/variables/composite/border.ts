import { generateId } from '@repo/shared/utils/id';
import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import type { CompositeBindingLeg } from './types';

/**
 * Border composite — fans out to the FIRST stroke's color + width slots.
 *
 * Tokens Studio caveat: Figma can't store independent stroke colors per
 * side, and applying multiple border tokens to a single layer makes the
 * last applied win. We mirror the simpler "first stroke" model.
 *
 *   Sub-field → target
 *   ─────────────────────────────────────
 *   color     → stroke[0].paint
 *   width     → stroke[0].width
 *   style     → SKIP (no atomic binding for stroke style yet — would require
 *               extending BindingTarget with a `style` field)
 *
 * Returns an empty plan when the node has no stroke. We don't auto-create
 * a stroke — match Tokens Studio's "apply only what already exists" feel
 * and keep the operation undoable as a single labeled transaction.
 */
export function planBorderBindings(node: BaseNode): CompositeBindingLeg[] {
  if (!hasComponent(node, 'strokes')) return [];
  const stroke = node.components.strokes.strokes[0];
  if (!stroke) return [];

  const strokeKey = stroke.referenceId ?? generateId();
  return [
    { target: { kind: 'stroke', strokeKey, field: 'paint' }, subField: 'color' },
    { target: { kind: 'stroke', strokeKey, field: 'width' }, subField: 'width' },
  ];
}
