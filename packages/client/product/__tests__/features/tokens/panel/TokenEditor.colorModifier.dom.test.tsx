/**
 * Integration test — drives the anchored Token editor for a color
 * token that already has a modifier, types into the modifier's Amount
 * field, asserts the new source string lands in the WorkspaceDoc's token
 * store once the editor is closed (closing commits). References go through verbatim so the engine resolves them at read
 * time; out-of-range numbers and garbage are rejected by the parser.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import { parseTokenId, type ColorModifier } from '@repo/engine/tokens';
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

function openModalWithModifier() {
  return renderTokenEditor(
    editTarget({ setId: SET_ID, tokenId: VAR_ID, path: TOKEN_PATH }),
    {
      setup: (doc) => {
        addTestSet(doc.tokenStore, {
          id: SET_ID,
          name: 'Colors',
          tokens: {
            [TOKEN_PATH]: {
              id: VAR_ID,
              name: TOKEN_PATH,
              type: 'color',
              value: {
                type: 'color',
                source: '#ff0000ff',
                modifier: SEED_MODIFIER,
              },
            },
          },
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

function readModifier(doc: WorkspaceDoc) {
  const token = getTestToken(doc.tokenStore, SET_ID, TOKEN_PATH);
  return token?.value.type === 'color' ? token.value.modifier : undefined;
}

describe('Token editor — color modifier Amount field', () => {
  afterEach(() => cleanup());

  it('typing a number in 0–1 persists it as the modifier source string', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = await openModifierAmount(user);
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '0.8');
    await user.keyboard('{Enter}');

    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );

    expect(readModifier(doc)).toEqual({ ...SEED_MODIFIER, value: '0.8' });
  });

  it('typing a {token} reference persists the source string verbatim', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = await openModifierAmount(user);
    await user.click(amount);
    await user.clear(amount);
    // userEvent treats `{` as a special-key opener; `{{` types a literal `{`.
    await user.type(amount, '{{opacity.hover}');
    await user.keyboard('{Enter}');

    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );

    expect(readModifier(doc)).toEqual({
      ...SEED_MODIFIER,
      value: '{opacity.hover}',
    });
  });

  it('typing a $reference (DTCG-style) persists the source string verbatim', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = await openModifierAmount(user);
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '$opacity.hover');
    await user.keyboard('{Enter}');

    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );

    expect(readModifier(doc)).toEqual({
      ...SEED_MODIFIER,
      value: '$opacity.hover',
    });
  });

  it('out-of-range numbers do not commit — modifier in store is unchanged', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = await openModifierAmount(user);
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '2');
    await user.keyboard('{Enter}');

    expect(amount.getAttribute('aria-invalid')).toBe('true');
    expect(readModifier(doc)).toEqual(SEED_MODIFIER);
  });

  it('garbage text does not commit — modifier in store is unchanged', async () => {
    const { user, doc } = await openModalWithModifier();

    const amount = await openModifierAmount(user);
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, 'abc');
    await user.keyboard('{Enter}');

    expect(amount.getAttribute('aria-invalid')).toBe('true');
    expect(readModifier(doc)).toEqual(SEED_MODIFIER);
  });
});
