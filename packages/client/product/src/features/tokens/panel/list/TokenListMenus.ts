import { createContext, use } from 'react';
import type { TokenType } from '@repo/engine/tokens';
import type { ApplyMenuNode } from '../../shared/components/buildApplyMenu';
import type { TokenSetOption } from './types';

/**
 * What the open menu of a pill offers. It follows the selection, so only the
 * menu reads it: a list of a thousand pills is not drawn again on every click.
 */
export interface TokenListMenusValue {
  applyMenuFor(type: TokenType): readonly ApplyMenuNode[];
  moveTargetsFor(setId: string): readonly TokenSetOption[];
}

export const TokenListMenus = createContext<TokenListMenusValue | null>(null);

export function useTokenListMenus(): TokenListMenusValue {
  const menus = use(TokenListMenus);
  if (!menus)
    throw new Error(
      'A pill of the token list must be used within TokenListMenus',
    );
  return menus;
}
