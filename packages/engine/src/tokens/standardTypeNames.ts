import type { TokenType } from './types';

/**
 * What one foreign `$type` spelling means to us.
 *
 * - `type` — the spelling is another name for a Crystal type we already carry.
 *   `converted: true` marks the ones where the SOURCE concept is not the target
 *   concept (a paragraph spacing becoming a Dimension), so the importer can say
 *   so; a plain rename (`border-radius` → `borderRadius`) says nothing.
 * - `by-value` — the target depends on the value: a unitless line height is a
 *   ratio (`number`), a unit-bearing one is a length (`dimension`).
 * - `retired` — a concept we deliberately no longer model. The Token is skipped
 *   and reported, never dropped in silence.
 */
export type StandardTypeResolution =
  | {
      readonly kind: 'type';
      readonly type: TokenType;
      readonly converted?: true;
    }
  | {
      readonly kind: 'by-value';
      readonly unitless: TokenType;
      readonly dimensional: TokenType;
    }
  | { readonly kind: 'retired'; readonly reason: string };

/**
 * THE alias table — every foreign `$type` spelling the importer accepts, in one
 * place.
 *
 * Three ecosystems write the same concept three ways: Tokens Studio uses
 * camelCase and pluralises some of it (`fontFamilies`, `lineHeights`), Penpot
 * uses kebab-case (`border-radius`, `stroke-width`), DTCG uses singular
 * camelCase and collapses most lengths into `dimension`. Our canonical
 * vocabulary is camelCase, and each type's own EMIT spelling lives on its
 * registry definition (`standard.dtcgType`) — this table is the IMPORT
 * direction and only ever names spellings that are not already canonical.
 *
 * The registry compiler validates it: every named type must exist, no spelling
 * may be declared twice, and no spelling may shadow a canonical `$type` we
 * emit. Adding an alias is one entry here and nothing else.
 */
export const STANDARD_TYPE_NORMALIZATION: Readonly<
  Record<string, StandardTypeResolution>
> = Object.freeze({
  // --- Tokens Studio (camelCase, some plural) + Penpot (kebab-case) ---
  fontFamily: { kind: 'type', type: 'fontFamily' },
  'font-family': { kind: 'type', type: 'fontFamily' },
  fontWeight: { kind: 'type', type: 'fontWeight' },
  'font-weight': { kind: 'type', type: 'fontWeight' },
  fontSize: { kind: 'type', type: 'fontSize' },
  'font-size': { kind: 'type', type: 'fontSize' },
  borderRadius: { kind: 'type', type: 'borderRadius' },
  'border-radius': { kind: 'type', type: 'borderRadius' },
  borderWidth: { kind: 'type', type: 'strokeWidth' },
  'border-width': { kind: 'type', type: 'strokeWidth' },
  strokeWidth: { kind: 'type', type: 'strokeWidth' },
  'stroke-width': { kind: 'type', type: 'strokeWidth' },
  letterSpacing: { kind: 'type', type: 'letterSpacing' },
  'letter-spacing': { kind: 'type', type: 'letterSpacing' },
  'text-case': { kind: 'type', type: 'textCase' },
  'text-decoration': { kind: 'type', type: 'textDecoration' },
  sizing: { kind: 'type', type: 'sizing' },
  spacing: { kind: 'type', type: 'spacing' },
  opacity: { kind: 'type', type: 'opacity' },
  boxShadow: { kind: 'type', type: 'shadow' },

  // DTCG names the composite `border`; ours is `stroke`, so the one place the
  // two vocabularies disagree is bridged here rather than in the parser.
  border: { kind: 'type', type: 'stroke' },

  // --- converted: a concept we no longer model on its own, but can carry ---
  lineHeight: { kind: 'by-value', unitless: 'number', dimensional: 'dimension' },
  lineHeights: {
    kind: 'by-value',
    unitless: 'number',
    dimensional: 'dimension',
  },
  paragraphSpacing: { kind: 'type', type: 'dimension', converted: true },
  'paragraph-spacing': { kind: 'type', type: 'dimension', converted: true },
  paragraphIndent: { kind: 'type', type: 'dimension', converted: true },
  'paragraph-indent': { kind: 'type', type: 'dimension', converted: true },
  // Penpot models rotation as its own token type; we read it as a Number.
  rotation: { kind: 'type', type: 'number', converted: true },

  // --- retired: no Crystal type carries these ---
  boolean: {
    kind: 'retired',
    reason: 'Crystal has no Boolean Token type',
  },
  string: {
    kind: 'retired',
    reason: 'Crystal has no free-text Token type',
  },
  asset: {
    kind: 'retired',
    reason: 'Crystal has no Asset Token type',
  },
  other: {
    kind: 'retired',
    reason: 'Crystal has no Other Token type',
  },
} satisfies Record<string, StandardTypeResolution>);
