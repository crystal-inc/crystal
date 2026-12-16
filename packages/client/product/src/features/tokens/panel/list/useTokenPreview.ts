import type { Token, TokenResolutionContextInput } from '@repo/engine/tokens';
import { pillPreview, type PillPreview } from '../domain/pillPreview';
import { useTokenResolution } from '../hooks/useTokenResolution';

export function useTokenPreview(
  token: Token,
  context?: TokenResolutionContextInput,
): PillPreview {
  return pillPreview(
    token.type,
    useTokenResolution(token.value, token.type, context),
  );
}
