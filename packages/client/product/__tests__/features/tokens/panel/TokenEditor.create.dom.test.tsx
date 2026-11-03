/**
 * Integration test — the create flow of the anchored Token editor.
 *
 * The type arrives preselected from the type Section whose `+` opened the
 * editor; a group-specific create keeps that type fixed.
 * What this file pins is that whatever type the form was opened for is the type
 * that gets stored — composites included, with no specialization step and no
 * scope selection on the way.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { TokenType } from '@repo/engine/tokens';
import { getTestToken, setTestToken } from '../../../_tokenTestUtils';
import { createTarget, renderTokenEditor } from './_tokenEditorHarness';

type UserEvent = ReturnType<typeof userEvent.setup>;

const SET_ID = 'create-set';

function openCreateModal(
  defaultType: TokenType | null = null,
  namePrefix: string | null = null,
) {
  return renderTokenEditor(
    createTarget({ type: defaultType, prefix: namePrefix }),
    {
      setup: (doc) => {
        doc.tokenStore.addSet({ id: SET_ID, name: 'Tokens', tokens: {} });
      },
    },
  );
}

async function typeName(user: UserEvent, name: string) {
  const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
  await user.click(nameInput);
  await user.clear(nameInput);
  await user.keyboard(name);
}

/** Numeric tokens require an explicit value before Create is offered. */
async function typeValue(user: UserEvent, value: string) {
  const valueInput = screen.getByLabelText('Value') as HTMLInputElement;
  await user.click(valueInput);
  await user.clear(valueInput);
  await user.keyboard(value);
}

describe('Token editor — create flow', () => {
  afterEach(() => cleanup());

  it('offers five common types and creates another type through the sixth select tile', async () => {
    const { user, doc } = await openCreateModal();
    expect(
      screen.getAllByRole('radio').map((option) => option.textContent),
    ).toEqual(['Color', 'Sizing', 'Spacing', 'Typography', 'Effect']);
    await user.click(
      screen.getByRole('combobox', { name: 'More token types' }),
    );
    await user.click(await screen.findByRole('option', { name: 'Number' }));
    expect(
      screen.getByRole('combobox', { name: 'More token types' }).textContent,
    ).toContain('Number');
    await typeName(user, 'count');
    await typeValue(user, '12');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    expect(getTestToken(doc.tokenStore, SET_ID, 'count')?.type).toBe('number');
  });

  it('saves the last shadow opacity draft when Create is clicked directly', async () => {
    const { doc, user } = await renderTokenEditor(
      createTarget({ type: 'effect' }),
      {
        setup: (doc) => {
          doc.tokenStore.addSet({ id: SET_ID, name: 'Tokens', tokens: {} });
        },
      },
    );
    await typeName(user, 'shadow.card');
    await user.clear(screen.getByRole('textbox', { name: 'Opacity' }));
    await user.type(screen.getByRole('textbox', { name: 'Opacity' }), '30%');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'shadow.card')?.value,
    ).toMatchObject({
      type: 'effect',
      parts: { opacity: '30%' },
    });
  });

  it.each([
    { type: 'color', text: '', alpha: 'ff' },
    { type: 'color', text: 'not a color', alpha: 'ff' },
    { type: 'effect', text: '', alpha: '40' },
    { type: 'effect', text: 'not a color', alpha: '40' },
  ] as const)(
    'blocks $type creation for color draft "$text" and allows correction',
    async ({ type, text, alpha }) => {
      const { user, doc } = await openCreateModal(type);
      await typeName(user, 'example');
      const create = screen.getByRole('button', { name: 'Create' });
      expect(create).toHaveProperty('disabled', false);
      const color = screen.getByRole('textbox', { name: 'Color value' });
      await user.clear(color);
      if (text) await user.type(color, text);
      expect(create).toHaveProperty('disabled', true);
      await user.keyboard('{Enter}');
      expect(getTestToken(doc.tokenStore, SET_ID, 'example')).toBeUndefined();
      expect(screen.getByRole('dialog', { name: 'New Token' })).toBeTruthy();

      await user.clear(color);
      await user.type(color, '#112233');
      await user.click(create);
      expect(
        getTestToken(doc.tokenStore, SET_ID, 'example')?.value,
      ).toMatchObject(
        type === 'color'
          ? { source: `#112233${alpha}` }
          : { parts: { color: `#112233${alpha}` } },
      );
    },
  );

  it('drops validation of a color field when switching to a type without it', async () => {
    const { user, doc } = await openCreateModal();
    await user.click(screen.getByRole('radio', { name: 'Color' }));
    await typeName(user, 'example');
    await user.clear(screen.getByRole('textbox', { name: 'Color value' }));
    expect(screen.getByRole('button', { name: 'Create' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(screen.getByRole('radio', { name: 'Typography' }));
    await user.click(screen.getByRole('button', { name: 'Create' }));
    expect(getTestToken(doc.tokenStore, SET_ID, 'example')?.type).toBe(
      'typography',
    );
  });

  it.each(['#112233', '#000000'])(
    'replaces an invalid color draft with picker commit %s',
    async (chosenColor) => {
      const { user, doc } = await openCreateModal('color');
      await typeName(user, 'example');
      await user.clear(screen.getByRole('textbox', { name: 'Color value' }));
      await user.type(
        screen.getByRole('textbox', { name: 'Color value' }),
        'invalid',
      );
      await user.click(
        screen.getByRole('button', { name: 'Edit token color' }),
      );
      const hex = await screen.findByRole('textbox', { name: 'Hex color' });
      await user.clear(hex);
      await user.type(hex, chosenColor);
      await user.keyboard('{Enter}');
      await user.keyboard('{Escape}');
      expect(
        screen.getByRole('textbox', { name: 'Color value' }),
      ).toHaveProperty('value', chosenColor);
      await user.click(screen.getByRole('button', { name: 'Create' }));
      expect(
        getTestToken(doc.tokenStore, SET_ID, 'example')?.value,
      ).toMatchObject({ source: `${chosenColor}ff` });
    },
  );

  it.each(['palette.blue', 'palette.red'])(
    'replaces a rejected referenced-color draft with picker selection %s',
    async (chosenPath) => {
      const { user, doc } = await renderTokenEditor(
        createTarget({
          type: 'effect',
          value: {
            type: 'effect',
            parts: {
              type: 'dropShadow',
              color: '{palette.red}',
              x: '0',
              y: '4',
              radius: '8',
              spread: '0',
            },
          },
        }),
        {
          setup: (doc) => {
            doc.tokenStore.addSet({ id: SET_ID, name: 'Tokens', tokens: {} });
            for (const [name, source] of [
              ['palette.red', '#ff0000ff'],
              ['palette.blue', '#0000ffff'],
            ] as const) {
              setTestToken(doc.tokenStore, SET_ID, name, {
                name,
                type: 'color',
                value: { type: 'color', source },
              });
            }
          },
        },
      );
      await typeName(user, 'example');
      await user.clear(screen.getByRole('textbox', { name: 'Color value' }));
      await user.type(
        screen.getByRole('textbox', { name: 'Color value' }),
        'invalid',
      );
      await user.click(
        screen.getByRole('button', { name: 'Use token reference for Color' }),
      );
      await user.click(
        await screen.findByRole('button', { name: new RegExp(chosenPath) }),
      );
      expect(
        screen.getByRole('textbox', { name: 'Color value' }),
      ).toHaveProperty('value', `{${chosenPath}}`);
      await user.click(screen.getByRole('button', { name: 'Create' }));
      expect(
        getTestToken(doc.tokenStore, SET_ID, 'example')?.value,
      ).toMatchObject({ parts: { color: `{${chosenPath}}` } });
    },
  );

  it.each(['keyboard', 'pointer'])(
    'validates nested modifier drafts and submits using %s',
    async (submit) => {
      const { user, doc } = await renderTokenEditor(
        createTarget({
          type: 'color',
          value: {
            type: 'color',
            source: '#ff0000ff',
            modifier: { type: 'lighten', value: '0.2', space: 'srgb' },
          },
        }),
        {
          setup: (doc) => {
            doc.tokenStore.addSet({ id: SET_ID, name: 'Tokens', tokens: {} });
          },
        },
      );
      await typeName(user, 'example');
      await user.click(
        screen.getByRole('button', { name: 'Edit token color' }),
      );
      await user.click(
        await screen.findByRole('button', { name: /advanced color options/i }),
      );
      const amount = await screen.findByLabelText('Amount');
      await user.clear(amount);
      await user.type(amount, 'invalid');
      expect(screen.getByRole('button', { name: 'Create' })).toHaveProperty(
        'disabled',
        true,
      );
      await user.clear(amount);
      await user.type(amount, '0.8');
      if (submit === 'keyboard') {
        await user.keyboard('{Enter}');
        await user.keyboard('{Escape}');
      }
      await user.click(screen.getByRole('button', { name: 'Create' }));
      expect(
        getTestToken(doc.tokenStore, SET_ID, 'example')?.value,
      ).toMatchObject({ modifier: { value: '0.8' } });
    },
  );

  it('stores the type the form was opened for', async () => {
    const { user, doc } = await openCreateModal('spacing');
    expect(screen.queryByRole('radiogroup', { name: 'Type' })).toBeNull();
    expect(
      screen.queryByRole('combobox', { name: 'More token types' }),
    ).toBeNull();

    await typeName(user, 'gap');
    await typeValue(user, '8');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(getTestToken(doc.tokenStore, SET_ID, 'gap')?.type).toBe('spacing');
  });

  it.each([
    {
      type: 'typography',
      name: 'heading',
      expected: {
        type: 'typography',
        parts: {
          fontFamily: 'Inter',
          fontSize: '16',
          fontWeight: '400',
          lineHeight: '24',
          letterSpacing: '0',
        },
      },
    },
    {
      type: 'effect',
      name: 'shadow.card',
      expected: {
        type: 'effect',
        parts: {
          type: 'dropShadow',
          color: '#00000040',
          x: '0',
          y: '4',
          radius: '8',
          spread: '0',
        },
      },
    },
  ] as const)(
    'creates $type with its displayed defaults after naming it',
    async ({ type, name, expected }) => {
      const { user, doc } = await openCreateModal(type);
      expect(screen.getByLabelText('Name')).toHaveProperty('value', '');
      expect(screen.getByRole('button', { name: 'Create' })).toHaveProperty(
        'disabled',
        true,
      );
      if (type === 'typography') {
        expect(screen.getByLabelText('Font family')).toHaveProperty(
          'value',
          'Inter',
        );
        expect(screen.getByLabelText('Line height')).toHaveProperty(
          'value',
          '24',
        );
      } else {
        expect(screen.getByLabelText('X')).toHaveProperty('value', '0');
        expect(screen.getByLabelText('Y')).toHaveProperty('value', '4');
      }
      await typeName(user, name);
      expect(screen.getByRole('button', { name: 'Create' })).toHaveProperty(
        'disabled',
        false,
      );
      await user.click(screen.getByRole('button', { name: 'Create' }));
      expect(getTestToken(doc.tokenStore, SET_ID, name)?.value).toEqual(
        expected,
      );
    },
  );

  it('numeric value typed then Create (without Enter/blur-commit) persists the typed value', async () => {
    const { user, doc } = await openCreateModal('spacing');

    await typeName(user, 'gap');

    const valueInput = screen.getByLabelText('Value') as HTMLInputElement;
    await user.click(valueInput);
    await user.clear(valueInput);
    await user.keyboard('16');

    // Click Create WITHOUT first pressing Enter/Tab. The blur-commit is debounced,
    // so Create must still persist the typed value — not the default.
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(getTestToken(doc.tokenStore, SET_ID, 'gap')?.value).toMatchObject({
      source: '16',
    });
  });

  /**
   * A cleared numeric value is a QUESTION, not a zero. The form used to
   * normalize it to '0' so that saving could never persist an unresolvable
   * source; it now refuses the save instead, which keeps the store just as
   * clean without inventing a number the designer never typed.
   */
  it('clearing a numeric value blocks Create rather than persisting a 0', async () => {
    const { user, doc } = await openCreateModal('spacing');

    await typeName(user, 'gap');
    await typeValue(user, '16');

    const valueInput = screen.getByLabelText('Value') as HTMLInputElement;
    await user.clear(valueInput);

    const save = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Create',
    });
    expect(save.disabled).toBe(true);
    expect(screen.getByText('Value cannot be empty')).toBeTruthy();
    await user.click(save);

    expect(getTestToken(doc.tokenStore, SET_ID, 'gap')).toBeUndefined();
  });

  it('offers no scope selection at all', async () => {
    const { user, doc } = await openCreateModal('strokeWidth');

    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).queryByRole('radiogroup', { name: 'Type' }),
    ).toBeNull();
    expect(within(dialog).queryByText('Scoping')).toBeNull();
    expect(within(dialog).queryByText(/scope/i)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Stroke' })).toBeNull();

    await typeName(user, 'brand');
    await typeValue(user, '2');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    const created = getTestToken(doc.tokenStore, SET_ID, 'brand');
    expect(created).toBeDefined();
    expect(Object.hasOwn(created as object, 'scopes')).toBe(false);
  });

  it('seeds the field with the group whose plus was pressed, and continues from there', async () => {
    const { user, doc } = await openCreateModal('color', 'brand.surface');

    // The group the `+` answered is already typed in, so the field reads the
    // way the path reads and the caret is simply after it.
    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    expect(nameInput.value).toBe('brand.surface.');

    await user.click(nameInput);
    await user.keyboard('raised');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    // The field IS the path: a Token's path is its identity, and no field on
    // the record holds a folder.
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'brand.surface.raised')?.type,
    ).toBe('color');
  });

  it('lets the seeded group be edited away, so the wrong plus is not a trap', async () => {
    const { user, doc } = await openCreateModal('color', 'brand.surface');

    // Nothing is joined on at save, so clearing the seed puts the Token where
    // the field says — one level up, or at the root.
    await typeName(user, 'brand.raised');
    await user.click(screen.getByRole('button', { name: 'Create' }));

    expect(getTestToken(doc.tokenStore, SET_ID, 'brand.raised')?.type).toBe(
      'color',
    );
    expect(
      getTestToken(doc.tokenStore, SET_ID, 'brand.surface.brand.raised'),
    ).toBeUndefined();
  });
});
