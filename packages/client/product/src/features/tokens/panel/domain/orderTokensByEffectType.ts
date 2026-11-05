import { EFFECT_TYPES } from '@repo/paint';
import type { TokenResolutionContextInput } from '@repo/engine/tokens';
import { resolveEffectTokenType } from '../../shared/domain/effectTokenType';
import type { EffectiveTokenEntry } from './effectiveTokens';

/** Stable subtype order inside one existing Effect parent-path group. */
export function orderTokensByEffectType(
  entries: readonly EffectiveTokenEntry[],
  context: TokenResolutionContextInput,
): readonly EffectiveTokenEntry[] {
  return entries
    .map((entry) => {
      const type = resolveEffectTokenType(entry.token.value, context);
      const order =
        type === undefined ? EFFECT_TYPES.length : EFFECT_TYPES.indexOf(type);
      return { entry, order };
    })
    .sort((a, b) => a.order - b.order)
    .map(({ entry }) => entry);
}
