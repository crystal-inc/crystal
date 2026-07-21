/**
 * Integration test — drives the full Edit Variable modal: types into Name +
 * Value fields, clicks Save, asserts the variable landed in the
 * WorkspaceDoc's variable store. The type comes from `defaultType` (set by
 * the category plus-button); the modal does not expose a type picker.
 */
import { describe, expect, it, afterEach, vi } from 'vitest';
import React from 'react';
import * as Y from 'yjs';
import { screen, cleanup, act } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import { createVariableId, parseVariableId, type Variable } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import { EditVariableModal } from '@/features/variables/shared/components/EditVariableModal';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet, getTestVariable } from '../../_variableTestUtils';

type UserEvent = ReturnType<typeof userEvent.setup>;

const SET_ID = 'test-set';

function openModal() {
  return renderWithDoc(
    <EditVariableModal
      setId={SET_ID}
      editSetId={null}
      editVariableId={null}
      editPath={null}
      defaultType="sizing"
      onClose={() => {}}
    />,
    {
      setup: (doc) => {
        addTestSet(doc.variableStore, { id: SET_ID, name: 'Sizes', variables: {} });
      },
    },
  );
}

async function fillAndSave(user: UserEvent, name: string, value: string) {
  const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
  await user.click(nameInput);
  await user.clear(nameInput);
  await user.keyboard(name);

  const valueInput = screen.getByLabelText('Value') as HTMLInputElement;
  await user.click(valueInput);
  await user.clear(valueInput);
  await user.keyboard(value);
  // Commit the autocomplete-debounced value before clicking Save —
  // otherwise the click races the 150ms blur debounce.
  await user.keyboard('{Enter}');

  await user.click(screen.getByRole('button', { name: 'Save' }));
}

describe('EditVariableModal — sizing creation flow', () => {
  afterEach(() => cleanup());

  it.each([
    ['10', '10'],
    ['10px', '10px'],
    ['1rem', '1rem'],
    ['50%', '50%'],
    ['-5px', '-5px'],
  ])('typing %j into the Value field persists source=%j', async (input, expectedSource) => {
    const { user, doc } = await openModal();

    await fillAndSave(user, 'spacingMd', input);

    const stored = getTestVariable(doc.variableStore, SET_ID, 'spacingMd');
    expect(stored?.value).toEqual({ type: 'sizing', source: expectedSource });
  });
});

const COLORS_SET = 'palette';
const BRAND_ID = parseVariableId('var-brand');
const CTA_ID = parseVariableId('var-cta');
const HERO_ID = parseVariableId('var-hero');

function seedRenamableColor(doc: WorkspaceDoc) {
  addTestSet(doc.variableStore, {
    id: COLORS_SET,
    name: 'Palette',
    variables: {
      brand: { id: BRAND_ID, name: 'brand', type: 'color', value: { type: 'color', source: '#ff0000ff' } } satisfies Variable,
      cta: { id: CTA_ID, name: 'cta', type: 'color', value: { type: 'color', source: '{brand}' } } satisfies Variable,
      hero: { id: HERO_ID, name: 'hero', type: 'color', value: { type: 'color', source: '$brand' } } satisfies Variable,
    },
  });
}

describe('EditVariableModal — rename consumer consent', () => {
  afterEach(() => cleanup());

  it('with checkbox checked, renames consumer references too', async () => {
    const { user, doc } = await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editSetId={COLORS_SET} editVariableId={BRAND_ID} editPath="brand" defaultType={null} onClose={() => {}} />,
      { setup: seedRenamableColor },
    );

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.click(nameInput);
    await user.clear(nameInput);
    await user.type(nameInput, 'primary');

    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: /Update 2 usages/i });
    expect(checkbox.checked).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(getTestVariable(doc.variableStore, COLORS_SET, 'cta')?.value).toMatchObject({ source: '{primary}' });
    expect(getTestVariable(doc.variableStore, COLORS_SET, 'hero')?.value).toMatchObject({ source: '$primary' });
    // brand should have moved to primary
    expect(getTestVariable(doc.variableStore, COLORS_SET, 'brand')).toBeUndefined();
    expect(getTestVariable(doc.variableStore, COLORS_SET, 'primary')).toBeDefined();
  });

  it('keeps stable-ID editing available when the visible path has multiple remote IDs', async () => {
    await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editSetId={COLORS_SET} editVariableId={BRAND_ID} editPath="brand" defaultType={null} onClose={() => {}} />,
      {
        setup: (doc) => {
          seedRenamableColor(doc);
          const set = doc.ydoc.getMap<Y.Map<unknown>>('sets').get(COLORS_SET)!;
          const variables = set.get('variables') as Y.Map<Y.Map<unknown>>;
          const duplicate = new Y.Map<unknown>();
          duplicate.set('path', 'brand');
          duplicate.set('type', 'color');
          duplicate.set('value', { type: 'color', source: '#000000ff' });
          duplicate.set('description', 'remote duplicate');
          variables.set(createVariableId(), duplicate);
        },
      },
    );

    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('brand');
    expect((screen.getByLabelText('Description') as HTMLInputElement).value).toBe('');
  });

  it('saves the exact ID out of a same-path conflict when consumer updates are disabled', async () => {
    const onClose = vi.fn();
    const remoteId = parseVariableId('var-remote-brand-conflict');
    const { user, doc } = await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editSetId={COLORS_SET} editVariableId={BRAND_ID} editPath="brand" defaultType={null} onClose={onClose} />,
      {
        setup: (workspace) => {
          seedRenamableColor(workspace);
          const set = workspace.ydoc.getMap<Y.Map<unknown>>('sets').get(COLORS_SET)!;
          const variables = set.get('variables') as Y.Map<Y.Map<unknown>>;
          const duplicate = new Y.Map<unknown>();
          duplicate.set('path', 'brand');
          duplicate.set('type', 'color');
          duplicate.set('value', { type: 'color', source: '#000000ff' });
          variables.set(remoteId, duplicate);
        },
      },
    );

    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'selected-brand');
    await user.type(screen.getByLabelText('Description'), 'selected exact id');
    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: /Update 2 usages/i });
    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(doc.variableStore.getVariable(BRAND_ID)).toMatchObject({
      path: 'selected-brand',
      description: 'selected exact id',
    });
    expect(doc.variableStore.getVariable(remoteId)).toMatchObject({ path: 'brand' });
    expect(doc.variableStore.getNameConflicts()).toEqual([]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not retarget an open edit when a remote peer replaces its ID at the same path', async () => {
    const onClose = vi.fn();
    const { user, doc } = await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editSetId={COLORS_SET} editVariableId={BRAND_ID} editPath="brand" defaultType={null} onClose={onClose} />,
      { setup: seedRenamableColor },
    );
    const original = doc.variableStore.getVariableAtPath(COLORS_SET, 'brand');
    if (original.kind !== 'Found') throw new Error('missing original');
    const set = doc.ydoc.getMap<Y.Map<unknown>>('sets').get(COLORS_SET)!;
    const variables = set.get('variables') as Y.Map<Y.Map<unknown>>;
    const replacementId = createVariableId();
    act(() => {
      doc.ydoc.transact(() => {
        variables.delete(original.variableId);
        const replacement = new Y.Map<unknown>();
        replacement.set('path', 'brand');
        replacement.set('type', 'string');
        replacement.set('value', { type: 'string', source: 'remote replacement' });
        variables.set(replacementId, replacement);
      }, 'remote');
    });
    const beforeAttempt = Y.encodeStateAsUpdate(doc.ydoc);

    expect(screen.getByRole('alert').textContent).toMatch(/changed|replaced|missing/i);
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(save);

    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual([...beforeAttempt]);
    expect(doc.variableStore.getVariable(replacementId)?.value).toEqual({
      type: 'string', source: 'remote replacement',
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not retarget a stale draft when its selected ID moves to the newly active set', async () => {
    const setA = 'launch-set-a';
    const setB = 'fallback-set-b';
    const variableId = parseVariableId('var-moved-between-sets');
    const onClose = vi.fn();
    const { user, doc, rerender } = await renderWithDoc(
      <EditVariableModal
        setId={setA}
        editSetId={setA}
        editVariableId={variableId}
        editPath="brand"
        defaultType={null}
        onClose={onClose}
      />,
      {
        setup: (workspace) => {
          addTestSet(workspace.variableStore, {
            id: setA,
            name: 'A',
            variables: {
              brand: {
                id: variableId,
                name: 'brand',
                type: 'color',
                value: { type: 'color', source: '#ff0000ff' },
              },
            },
          });
          addTestSet(workspace.variableStore, { id: setB, name: 'B', variables: {} });
        },
      },
    );
    await user.type(screen.getByLabelText('Description'), 'stale local draft');
    act(() => {
      const moved = doc.variableStore.moveVariable({
        variableId,
        expectedSource: { setId: setA, path: 'brand' },
        destination: { setId: setB, path: 'brand' },
      });
      expect(moved.ok).toBe(true);
      doc.variableStore.removeSet(setA);
    });
    rerender(
      <EditVariableModal
        setId={setB}
        editSetId={setA}
        editVariableId={variableId}
        editPath="brand"
        defaultType={null}
        onClose={onClose}
      />,
    );
    const beforeAttempt = Y.encodeStateAsUpdate(doc.ydoc);

    expect(screen.getByRole('alert').textContent).toMatch(/moved|changed/i);
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await user.click(save);
    expect([...Y.encodeStateAsUpdate(doc.ydoc)]).toEqual([...beforeAttempt]);
    expect(doc.variableStore.getVariable(variableId)?.description).toBeUndefined();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('with checkbox unchecked, leaves consumer references pointing at the old path', async () => {
    const { user, doc } = await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editSetId={COLORS_SET} editVariableId={BRAND_ID} editPath="brand" defaultType={null} onClose={() => {}} />,
      { setup: seedRenamableColor },
    );

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.click(nameInput);
    await user.clear(nameInput);
    await user.type(nameInput, 'primary');

    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: /Update 2 usages/i });
    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(getTestVariable(doc.variableStore, COLORS_SET, 'cta')?.value).toMatchObject({ source: '{brand}' });
    expect(getTestVariable(doc.variableStore, COLORS_SET, 'hero')?.value).toMatchObject({ source: '$brand' });
  });

  it('hides the consent row when the name has not changed', async () => {
    await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editSetId={COLORS_SET} editVariableId={BRAND_ID} editPath="brand" defaultType={null} onClose={() => {}} />,
      { setup: seedRenamableColor },
    );

    expect(screen.queryByLabelText(/Update .* usages/i)).toBeNull();
  });

  it('hides the consent row when the variable has zero usages', async () => {
    const { user } = await renderWithDoc(
      <EditVariableModal setId={COLORS_SET} editSetId={COLORS_SET} editVariableId={CTA_ID} editPath="cta" defaultType={null} onClose={() => {}} />,
      {
        setup: (doc) => {
          // Seed cta as a literal color with NO consumers (the seedRenamableColor
          // setup has cta referencing brand, which would make brand have 2 usages
          // but cta itself has 0 inbound usages). Just need a clean isolated var.
          addTestSet(doc.variableStore, {
            id: COLORS_SET,
            name: 'Palette',
            variables: {
              cta: {
                id: CTA_ID,
                name: 'cta',
                type: 'color',
                value: { type: 'color', source: '#ffaa00ff' },
              } satisfies Variable,
            },
          });
        },
      },
    );

    const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
    await user.click(nameInput);
    await user.clear(nameInput);
    await user.type(nameInput, 'highlight');

    expect(screen.queryByLabelText(/Update .* usages/i)).toBeNull();
  });
});
