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
  it.each(['0.5px', '2', 'invalid'])(
    'blocks Create and Enter for invalid live opacity %s and permits correction',
    async (text) => {
      const { user, doc } = await openEffectEditor();
      const create = screen.getByRole('button', { name: 'Create' });
      const opacity = screen.getByRole('textbox', { name: 'Opacity' });
      expect(create).toHaveProperty('disabled', false);
      await user.clear(opacity);
      await user.type(opacity, text);
      expect(create).toHaveProperty('disabled', true);
      await user.click(create);
      expect(
        getTestToken(doc.tokenStore, SET_ID, 'shadow.card'),
      ).toBeUndefined();
      await user.click(opacity);
      await user.keyboard('{Enter}');
      expect(
        getTestToken(doc.tokenStore, SET_ID, 'shadow.card'),
      ).toBeUndefined();
      await user.clear(opacity);
      await user.type(opacity, '30%');
      expect(create).toHaveProperty('disabled', false);
      await user.click(create);
      expect(
        getTestToken(doc.tokenStore, SET_ID, 'shadow.card')?.value,
      ).toMatchObject({
        type: 'effect',
        parts: { opacity: '30%' },
      });
    },
  );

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

  it('clears invalid opacity back to inherited color alpha', async () => {
    const { user, doc } = await openEffectEditor();
    const opacity = screen.getByRole('textbox', { name: 'Opacity' });
    await user.clear(opacity);
    await user.type(opacity, '2');
    expect(screen.getByRole('button', { name: 'Create' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.clear(opacity);
    await user.click(screen.getByRole('button', { name: 'Create' }));
    const value = getTestToken(doc.tokenStore, SET_ID, 'shadow.card')?.value;
    expect(value).toMatchObject({
      type: 'effect',
      parts: { color: '#00000040' },
    });
    expect(value && 'parts' in value && value.parts).not.toHaveProperty(
      'opacity',
    );
  });
});
