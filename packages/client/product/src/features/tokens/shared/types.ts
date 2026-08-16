import type { Token } from '@repo/engine/tokens';

export interface FilteredToken {
  path: string;
  token: Token;
}

export interface FilteredTokenGroup {
  setId: string;
  setName: string;
  tokens: FilteredToken[];
}
