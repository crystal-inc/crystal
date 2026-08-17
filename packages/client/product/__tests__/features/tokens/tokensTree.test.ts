import { describe, expect, it } from 'vitest';
import type { Token, TokenId } from '@repo/engine/tokens';
import { buildTokensTree } from '@/features/tokens/shared/components/tokensTree';

describe('buildTokensTree', () => {
  it('keeps dotted Token grouping independent from slash-based Set grouping', () => {
    const id = 'token-button-label' as TokenId;
    const token: Token = {
      id,
      setId: 'product/buttons',
      path: 'button.label.primary',
      name: 'button.label.primary',
      type: 'fontFamily',
      value: { type: 'fontFamily', source: 'Continue' },
    };

    expect(buildTokensTree([[id, 'button.label.primary', token]])).toEqual([
      { kind: 'folder', path: 'button', label: 'button', level: 0 },
      { kind: 'folder', path: 'button.label', label: 'label', level: 1 },
      {
        kind: 'leaf',
        path: 'button.label.primary',
        tokenId: id,
        token,
        label: 'primary',
        level: 2,
        parentPath: 'button.label',
      },
    ]);
  });
});
