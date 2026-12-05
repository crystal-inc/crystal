import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { addTestSet, getTestToken } from '../../../_tokenTestUtils';
import { createTarget, renderTokenEditor } from './_tokenEditorHarness';

const SET_ID = 'opacity-authoring';

afterEach(() => cleanup());

async function openEffectEditor(withReferenceOnly = false) {
  const result = await renderTokenEditor(createTarget({ type: 'effect' }), {
    setup: (doc) => {
      doc.tokenStore.addSet({ id: SET_ID, name: 'Tokens', tokens: {} });
      if (withReferenceOnly) {
        addTestSet(doc.tokenStore, {
          id: 'references',
          name: 'References',
          tokens: {
            alpha: {
              name: 'alpha',
              type: 'opacity',
              value: { type: 'opacity', source: '40%' },
            },
          },
        });
        doc.tokenStore.setTokenSetStatus('references', 'reference-only');
      }
    },
  });
  await result.user.type(screen.getByLabelText('Name'), 'shadow.card');
  return result;
}

describe('Token editor opacity drafts', () => {
  it('rejects invalid Create and Enter, then saves corrected opacity or clears to color alpha', async () => {
    const { user, doc, reopen } = await openEffectEditor();
    const rows = [
      { text: '0.5px', path: 'shadow.card', corrected: '30%' },
      { text: '2', path: 'shadow.outOfRange', corrected: '30%' },
      { text: 'invalid', path: 'shadow.invalid', corrected: '30%' },
      { text: '2', path: 'shadow.inherited', corrected: '' },
    ];
    for (const [index, { text, path, corrected }] of rows.entries()) {
      if (index > 0) {
        await reopen(createTarget({ type: 'effect', key: index + 1 }));
        await user.type(screen.getByLabelText('Name'), path);
      }
      expect(getTestToken(doc.tokenStore, SET_ID, path)).toBeUndefined();
      const create = screen.getByRole('button', { name: 'Create' });
      const opacity = screen.getByRole('textbox', { name: 'Opacity' });
      expect(create).toHaveProperty('disabled', false);
      await user.clear(opacity);
      await user.type(opacity, text);
      expect(create).toHaveProperty('disabled', true);
      if (corrected) {
        await user.click(create);
        expect(getTestToken(doc.tokenStore, SET_ID, path)).toBeUndefined();
        await user.click(opacity);
        await user.keyboard('{Enter}');
        expect(getTestToken(doc.tokenStore, SET_ID, path)).toBeUndefined();
      }
      await user.clear(opacity);
      if (corrected) await user.type(opacity, corrected);
      expect(create).toHaveProperty('disabled', false);
      await user.click(create);
      const value = getTestToken(doc.tokenStore, SET_ID, path)?.value;
      if (corrected) {
        expect(value).toMatchObject({
          type: 'effect',
          parts: { opacity: '30%' },
        });
      } else {
        expect(value).toMatchObject({
          type: 'effect',
          parts: { color: '#00000040' },
        });
        expect(value && 'parts' in value && value.parts).not.toHaveProperty(
          'opacity',
        );
      }
    }
  });

  it('replaces an invalid opacity draft with a reference-only Token from the picker', async () => {
    const { user, doc } = await openEffectEditor(true);
    const opacity = screen.getByRole('textbox', { name: 'Opacity' });
    await user.clear(opacity);
    await user.type(opacity, '2');
    const create = screen.getByRole('button', { name: 'Create' });
    expect(create).toHaveProperty('disabled', true);
    await user.click(
      screen.getByRole('button', { name: 'Use token reference for Opacity' }),
    );
    await user.click(await screen.findByRole('button', { name: 'alpha' }));
    expect(create).toHaveProperty('disabled', false);
    await user.click(create);
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'shadow.card')?.value,
    ).toMatchObject({
      type: 'effect',
      parts: { opacity: '{alpha}' },
    });
  });
});
