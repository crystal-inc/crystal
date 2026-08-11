import type { Scope } from './types';

/**
 * The one selection whose box is drawn turned: exactly one element.
 *
 * This is deliberately about the whole selection rather than one scope. Two
 * elements in different parents each make a one-member scope, but their two
 * chrome boxes are still axis-aligned because the selection holds two elements.
 */
export function isSingleElementSelection(scopes: readonly Scope[]): boolean {
  return scopes.length === 1 && scopes[0]!.members.length === 1;
}
