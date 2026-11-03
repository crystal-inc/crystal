/**
 * A colour Token can be WRITTEN as a reference, and the form shows what it
 * resolves to.
 *
 * The Value field used to be a hex field: it displayed `cssToRgba(source)` and
 * committed only what `hexToRgba` parsed, so `{primitives.color.base}` was
 * discarded without a word — a referenced colour Token could be seeded but
 * never authored, and the reference branch of the editor only ever rendered for
 * a state the form itself could not reach. Displaying one and authoring one are
 * two halves of the same defect and are pinned together here.
 *
 * Trophy-style: the real anchored Token editor over a real `WorkspaceDoc`, driven by
 * typing and Enter, asserting the store.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { parseTokenId, type ColorModifier } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  addTestSet,
  getTestToken,
  setTestToken,
} from '../../../_tokenTestUtils';
import { editTarget, renderTokenEditor } from './_tokenEditorHarness';

const SET_ID = 'core';
const TOKEN_PATH = 'color.brand';
const TOKEN_ID = parseTokenId('var-color-brand');
const BASE_PATH = 'primitives.color.base';
const BASE_HEX = '#ff6d00ff';

/** The Value field. It carries its own name — see `ColorSourceInput`. */
function colorField(): HTMLInputElement {
  return screen.getByLabelText('Color value') as HTMLInputElement;
}

function openModal(seededSource: string, modifier?: ColorModifier) {
  return renderTokenEditor(
    editTarget({ setId: SET_ID, tokenId: TOKEN_ID, path: TOKEN_PATH }),
    {
      setup: (doc: WorkspaceDoc) => {
        addTestSet(doc.tokenStore, {
          id: SET_ID,
          name: 'core',
          tokens: {
            [TOKEN_PATH]: {
              id: TOKEN_ID,
              name: TOKEN_PATH,
              type: 'color',
              value: modifier
                ? { type: 'color', source: seededSource, modifier }
                : { type: 'color', source: seededSource },
            },
          },
        });
        setTestToken(doc.tokenStore, SET_ID, BASE_PATH, {
          name: BASE_PATH,
          type: 'color',
          value: { type: 'color', source: BASE_HEX },
        });
      },
      userEventOptions: { delay: null },
    },
  );
}

function storedSource(doc: WorkspaceDoc): string | undefined {
  const token = getTestToken(doc.tokenStore, SET_ID, TOKEN_PATH);
  return token?.value.type === 'color' ? token.value.source : undefined;
}

describe('Token editor — a colour authored as a reference', () => {
  afterEach(() => cleanup());

  it('shows six-digit hex without changing stored alpha when focused and blurred', async () => {
    const { user, doc } = await openModal('#11223380');
    expect(colorField().value).toBe('#112233');
    await user.click(colorField());
    await user.tab();
    expect(storedSource(doc)).toBe('#11223380');
  });

  it('editing RGB keeps the separately authored alpha', async () => {
    const { user, doc } = await openModal('#11223380');
    await user.clear(colorField());
    await user.type(colorField(), '#445566');
    await user.keyboard('{Enter}');
    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );
    expect(storedSource(doc)).toBe('#44556680');
  });

  it('discards a pending edit on unmount when its visible color draft is invalid', async () => {
    const { user, doc, unmount } = await openModal('#11223380');
    await user.clear(colorField());
    await user.type(colorField(), '#445566');
    await user.tab();
    await user.clear(colorField());
    await user.type(colorField(), 'invalid');
    await act(async () => unmount());
    expect(storedSource(doc)).toBe('#11223380');
  });

  it('typing a {token} reference persists it verbatim', async () => {
    const { user, doc } = await openModal('#000000ff');

    const field = colorField();
    await user.click(field);
    await user.clear(field);
    // userEvent treats `{` as a special-key opener; `{{` types a literal `{`.
    await user.type(field, `{{${BASE_PATH}}`);
    await user.keyboard('{Enter}');
    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );

    expect(storedSource(doc)).toBe(`{${BASE_PATH}}`);
  });

  it('a $reference (DTCG-style) persists verbatim too', async () => {
    const { user, doc } = await openModal('#000000ff');

    const field = colorField();
    await user.click(field);
    await user.clear(field);
    await user.type(field, `$${BASE_PATH}`);
    await user.keyboard('{Enter}');
    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );

    expect(storedSource(doc)).toBe(`$${BASE_PATH}`);
  });

  it('a CSS colour is still normalized to eight-digit hex', async () => {
    const { user, doc } = await openModal('#000000ff');

    const field = colorField();
    await user.click(field);
    await user.clear(field);
    await user.type(field, '#ff6d00');
    await user.keyboard('{Enter}');
    await user.click(
      screen.getByRole('button', { name: 'Close token editor' }),
    );

    expect(storedSource(doc)).toBe(BASE_HEX);
  });

  it('a reference shows the colour it resolves to', async () => {
    await openModal(`{${BASE_PATH}}`);

    expect(
      screen.getByRole('img', { name: `Resolved color #ff6d00` }),
    ).toBeTruthy();
  });

  it("a modifier is accounted for — the form shows the Token's colour, not its base", async () => {
    await openModal(`{${BASE_PATH}}`, {
      type: 'lighten',
      value: '0.35',
      space: 'srgb',
    });

    const swatch = screen.getByRole('img', { name: /^Resolved color #/ });

    expect(swatch.getAttribute('aria-label')).not.toBe(
      `Resolved color ${BASE_HEX}`,
    );
  });

  it('a reference to nothing paints no colour and names what is missing', async () => {
    await openModal('{palette.missing}');

    expect(
      screen.getByRole('img', {
        name: 'Unresolved color — No Token named "palette.missing"',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('img', { name: /^Resolved color/ })).toBeNull();
  });

  it('a source that is neither colour nor reference is kept and refused, not discarded', async () => {
    const { user, doc } = await openModal('#000000ff');

    const field = colorField();
    await user.click(field);
    await user.clear(field);
    await user.type(field, 'brandish');
    await user.keyboard('{Enter}');

    expect(field.value).toBe('brandish');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(storedSource(doc)).toBe('#000000ff');
  });
});
