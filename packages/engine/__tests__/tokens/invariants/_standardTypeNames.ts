import { COMPILED_TOKEN_REGISTRY } from '../../../src/tokens/registry';
import {
  STANDARD_TYPE_NORMALIZATION,
  type StandardTypeResolution,
} from '../../../src/tokens/standardTypeNames';
import type { TokenType } from '../../../src/tokens/types';

/** Every foreign `$type` spelling the importer accepts, from the table itself. */
export function aliasSpellings(): string[] {
  return Object.keys(STANDARD_TYPE_NORMALIZATION);
}

/** Every `$type` the registry EMITS, from the definitions themselves. */
export function canonicalSpellings(): ReadonlySet<string> {
  return new Set(
    COMPILED_TOKEN_REGISTRY.definitions
      .map(({ standard }) => standard?.dtcgType)
      .filter((spelling): spelling is string => spelling !== undefined),
  );
}

/** The Token types one resolution can produce. */
export function targetsOf(resolution: StandardTypeResolution): TokenType[] {
  switch (resolution.kind) {
    case 'type':
      return [resolution.type];
    case 'by-value':
      return [resolution.unitless, resolution.dimensional];
    case 'retired':
      return [];
  }
}
