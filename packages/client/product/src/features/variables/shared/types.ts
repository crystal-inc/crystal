import type { Token } from '@repo/engine/variables';

export interface FilteredToken {
  path: string;
  token: Token;
}

export interface FilteredTokenGroup {
  setId: string;
  setName: string;
  tokens: FilteredToken[];
}
