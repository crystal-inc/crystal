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

  it("puts a folder's own Tokens above its sub-folders, whatever order they arrive in", () => {
    const tree = buildTokensTree([
      entry('color.primary.500'),
      entry('color.400'),
    ]);

    // `color.400` is a SIBLING of the `primary` folder, not one of its shades.
    // Depth is said by indentation alone here, so a Token emitted after that
    // subtree reads as part of it.
    expect(tree.map((node) => node.path)).toEqual([
      'color',
      'color.400',
      'color.primary',
      'color.primary.500',
    ]);
  });

  it('keeps arrival order within the Tokens of one folder', () => {
    const tree = buildTokensTree([entry('color.500'), entry('color.400')]);

    // The rule reorders across the folder/Token boundary and nowhere else —
    // it is not a sort, so the caller's order still decides among siblings.
    expect(tree.map((node) => node.path)).toEqual([
      'color',
      'color.500',
      'color.400',
    ]);
  });
});

/**
 * One `buildTokensTree` entry for a Token at `path`.
 *
 * It returns the TUPLE rather than the Token because `Token.id` and
 * `Token.path` are both optional — reading them back off the record to build
 * the tuple would hand the builder `TokenId | undefined`.
 */
function entry(path: string): [TokenId, string, Token] {
  const id = path as TokenId;
  return [
    id,
    path,
    {
      id,
      setId: 'set',
      path,
      name: path,
      type: 'color',
      value: { type: 'color', source: '#000000' },
    },
  ];
}
