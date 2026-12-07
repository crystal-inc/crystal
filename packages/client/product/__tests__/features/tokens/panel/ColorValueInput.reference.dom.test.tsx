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

function openModal(
  seededSource: string,
  additional: ReadonlyArray<{
    path: string;
    source: string;
    modifier?: ColorModifier;
  }> = [],
) {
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
              value: { type: 'color', source: seededSource },
            },
          },
        });
        setTestToken(doc.tokenStore, SET_ID, BASE_PATH, {
          name: BASE_PATH,
          type: 'color',
          value: { type: 'color', source: BASE_HEX },
        });
        for (const { path, source, modifier } of additional) {
          setTestToken(doc.tokenStore, SET_ID, path, {
            name: path,
            type: 'color',
            value: { type: 'color', source, ...(modifier ? { modifier } : {}) },
          });
        }
      },
      userEventOptions: { delay: null },
    },
  );
}

function targetFor(doc: WorkspaceDoc, path: string, key: number) {
  const located = doc.tokenStore.getTokenAtPath(SET_ID, path);
  if (located.kind !== 'Found') throw new Error(`Missing color token ${path}`);
  return editTarget({ setId: SET_ID, path, key, tokenId: located.tokenId });
}

function storedSource(
  doc: WorkspaceDoc,
  path = TOKEN_PATH,
): string | undefined {
  const token = getTestToken(doc.tokenStore, SET_ID, path);
  return token?.value.type === 'color' ? token.value.source : undefined;
}

describe('Token editor — a colour authored as a reference', () => {
  afterEach(() => cleanup());

  it('shows six-digit hex and retains separately authored alpha on blur and RGB editing', async () => {
    const { user, doc } = await openModal('#11223380');
    expect(colorField().value).toBe('#112233');
    await user.click(colorField());
    await user.tab();
    expect(storedSource(doc)).toBe('#11223380');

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

  it('persists brace and dollar references verbatim and normalizes a CSS literal', async () => {
    const seed = '#000000ff';
    const rows = [
      {
        path: TOKEN_PATH,
        typed: `{{${BASE_PATH}}`,
        persisted: `{${BASE_PATH}}`,
      },
      {
        path: 'color.dollar',
        typed: `$${BASE_PATH}`,
        persisted: `$${BASE_PATH}`,
      },
      { path: 'color.literal', typed: '#ff6d00', persisted: BASE_HEX },
    ];
    const { user, doc, reopen } = await openModal(
      seed,
      rows.slice(1).map(({ path }) => ({ path, source: seed })),
    );
    for (const [index, { path, typed, persisted }] of rows.entries()) {
      if (index > 0) await reopen(targetFor(doc, path, index + 1));
      expect(storedSource(doc, path)).toBe(seed);
      const field = colorField();
      await user.click(field);
      await user.clear(field);
      // A doubled opening brace types a literal brace through user-event.
      await user.type(field, typed);
      await user.keyboard('{Enter}');
      await user.click(
        screen.getByRole('button', { name: 'Close token editor' }),
      );
      expect(storedSource(doc, path)).toBe(persisted);
    }
  });

  it('shows separately authored resolved, modified and missing color references', async () => {
    const reference = `{${BASE_PATH}}`;
    const { doc, reopen } = await openModal(reference, [
      {
        path: 'color.modified',
        source: reference,
        modifier: { type: 'lighten', value: '0.35', space: 'srgb' },
      },
      { path: 'color.missing', source: '{palette.missing}' },
    ]);
    expect(
      screen.getByRole('img', { name: 'Resolved color #ff6d00' }),
    ).toBeTruthy();

    await reopen(targetFor(doc, 'color.modified', 2));
    const swatch = screen.getByRole('img', { name: /^Resolved color #/ });
    expect(swatch.getAttribute('aria-label')).not.toBe(
      'Resolved color #ff6d00',
    );

    await reopen(targetFor(doc, 'color.missing', 3));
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
