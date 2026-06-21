import type { BaseNode } from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { TYPOGRAPHY_FIELDS } from '@repo/engine/variables';
import type { CompositeBindingLeg } from './types';

/**
 * Typography composite — fans out to 8 atomic text-field bindings on a text
 * node. Returns an empty plan for non-text nodes.
 *
 * Applying a typography token replaces all eight styling decisions
 * (fontFamily, fontSize, fontWeight, lineHeight, letterSpacing,
 * paragraphSpacing, textCase, textDecoration). `content` is NOT part of
 * typography — it's text data, not styling.
 */
export function planTypographyBindings(node: BaseNode): CompositeBindingLeg[] {
  if (!hasComponent(node, 'text')) return [];
  return TYPOGRAPHY_FIELDS.map((target) => ({ target, subField: target.field }));
}
