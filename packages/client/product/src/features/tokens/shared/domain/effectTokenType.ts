import { EFFECT_TYPES, type EffectType } from '@repo/paint';
import {
  resolveTokenValue,
  type TokenValue,
  type TokenResolutionContextInput,
} from '@repo/engine/tokens';

/** The resolved effect kind, including aliases and the caller's active themes. */
export function resolveEffectTokenType(
  value: TokenValue,
  context: TokenResolutionContextInput,
): EffectType | undefined {
  if (value.type !== 'effect') return undefined;
  const result = resolveTokenValue(value, 'effect', context);
  if (
    result.kind !== 'Resolved' ||
    typeof result.value !== 'object' ||
    result.value === null ||
    !('type' in result.value)
  )
    return undefined;
  const resolved = result.value;
  return EFFECT_TYPES.find((type) => type === resolved.type);
}
