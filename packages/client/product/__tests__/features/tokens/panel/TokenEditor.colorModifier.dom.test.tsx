/**
 * Integration test — drives the anchored Token editor for a color
 * token that already has a modifier, types into the modifier's Amount
 * field, asserts the new source string lands in the WorkspaceDoc's token
 * store once the editor is closed (closing commits). References go through verbatim so the engine resolves them at read
 * time; out-of-range numbers and garbage are rejected by the parser.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import {
  parseTokenId,
  type ColorModifier,
  type Token,
} from '@repo/engine/tokens';
import { addTestSet, getTestToken } from '../../../_tokenTestUtils';
import { editTarget, renderTokenEditor } from './_tokenEditorHarness';
import type { WorkspaceDoc } from '@repo/workspace';

const SET_ID = 'colors';
const TOKEN_PATH = 'brand';
const VAR_ID = parseTokenId('var-brand-modifier');

const SEED_MODIFIER: ColorModifier = {
  type: 'alpha',
  value: '0.5',
  space: 'srgb',
};

function openModalWithModifier(paths: readonly string[]) {
  return renderTokenEditor(
    editTarget({ setId: SET_ID, tokenId: VAR_ID, path: TOKEN_PATH }),
    {
      setup: (doc) => {
        addTestSet(doc.tokenStore, {
          id: SET_ID,
          name: 'Colors',
          tokens: Object.fromEntries(
            paths.map((path) => [
              path,
              {
                ...(path === TOKEN_PATH ? { id: VAR_ID } : {}),
                name: path,
                type: 'color',
                value: {
                  type: 'color',
                  source: '#ff0000ff',
                  modifier: SEED_MODIFIER,
                },
              } satisfies Token,
            ]),
          ),
        });
      },
    },
  );
}

/**
 * Reach the modifier's Amount field the way a user does: a Token's colour is
 * edited in the picker, and the modifier sits behind that picker's own
 * "Advanced" disclosure — the same place a node's fill keeps it.
 */
async function openModifierAmount(
  user: Awaited<ReturnType<typeof openModalWithModifier>>['user'],
) {
  await user.click(screen.getByRole('button', { name: 'Edit token color' }));
  await user.click(
    await screen.findByRole('button', { name: /advanced color options/i }),
  );
  return (await screen.findByLabelText('Amount')) as HTMLInputElement;
}

function readModifier(doc: WorkspaceDoc, path: string) {
  const token = getTestToken(doc.tokenStore, SET_ID, path);
  return token?.value.type === 'color' ? token.value.modifier : undefined;
}

function modifierTarget(doc: WorkspaceDoc, path: string, key: number) {
  const located = doc.tokenStore.getTokenAtPath(SET_ID, path);
  if (located.kind !== 'Found') throw new Error(`Missing color token ${path}`);
  return editTarget({ setId: SET_ID, path, key, tokenId: located.tokenId });
}

describe('Token editor — color modifier Amount field', () => {
  afterEach(() => cleanup());

  it('persists numeric, brace reference and dollar reference amounts verbatim', async () => {
    const rows = [
      { path: TOKEN_PATH, typed: '0.8', expected: '0.8' },
      {
        path: 'brand-brace',
        typed: '{{opacity.hover}',
        expected: '{opacity.hover}',
      },
      {
        path: 'brand-dollar',
        typed: '$opacity.hover',
        expected: '$opacity.hover',
      },
    ];
    const { user, doc, reopen } = await openModalWithModifier(
      rows.map(({ path }) => path),
    );
    for (const [index, { path, typed, expected }] of rows.entries()) {
      if (index > 0) await reopen(modifierTarget(doc, path, index + 1));
      expect(readModifier(doc, path)).toEqual(SEED_MODIFIER);
      const amount = await openModifierAmount(user);
      await user.click(amount);
      await user.clear(amount);
      await user.type(amount, typed);
      await user.keyboard('{Enter}');
      await user.click(
        screen.getByRole('button', { name: 'Close token editor' }),
      );
      expect(readModifier(doc, path), path).toEqual({
        ...SEED_MODIFIER,
        value: expected,
      });
    }
  });

  it('rejects out-of-range and nonnumeric amounts without changing their tokens', async () => {
    const rows = [
      { path: TOKEN_PATH, typed: '2' },
      { path: 'brand-nonnumeric', typed: 'abc' },
    ];
    const { user, doc, reopen, unmount } = await openModalWithModifier(
      rows.map(({ path }) => path),
    );
    const expectOriginalModifiers = () => {
      for (const { path } of rows) {
        expect(readModifier(doc, path), path).toEqual(SEED_MODIFIER);
      }
    };
    for (const [index, { path, typed }] of rows.entries()) {
      if (index > 0) {
        await reopen(modifierTarget(doc, path, index + 1));
        expect(screen.queryByLabelText('Amount')).toBeNull();
        expect(screen.queryByRole('textbox', { name: 'Hex color' })).toBeNull();
        expectOriginalModifiers();
      }
      const amount = await openModifierAmount(user);
      await user.click(amount);
      await user.clear(amount);
      await user.type(amount, typed);
      await user.keyboard('{Enter}');
      expect(amount.getAttribute('aria-invalid'), path).toBe('true');
      expectOriginalModifiers();
    }
    unmount();
    expect(screen.queryByLabelText('Amount')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Hex color' })).toBeNull();
    expectOriginalModifiers();
  });
});
