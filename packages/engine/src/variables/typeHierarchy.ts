import { DIMENSION_SUBTYPES } from './helpers';

/** General "umbrella" types → the set of specific types they are an ancestor of. */
export const GENERAL_TYPE_CHILDREN: Readonly<Record<string, ReadonlySet<string>>> = {
  number: new Set<string>([...DIMENSION_SUBTYPES, 'opacity']),
};

/**
 * True when `general` is an umbrella type that subsumes the more specific
 * `specific` type — e.g. a general `number` is an ancestor of `sizing`,
 * `spacing`, `opacity`, etc. A type is never its own ancestor.
 */
export function isGeneralAncestorOf(general: string, specific: string): boolean {
  return GENERAL_TYPE_CHILDREN[general]?.has(specific) ?? false;
}
