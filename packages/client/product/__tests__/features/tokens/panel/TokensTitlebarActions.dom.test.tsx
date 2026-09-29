/**
 * The Tokens titlebar: the pin that puts the module on the canvas, and the `⋯`
 * menu that holds the whole-document Token verbs plus the temporary Set and
 * Theme management entries (spec §4.1.1, §11).
 *
 * Trophy-style: a real `WorkspaceDoc`, driven the way a user drives it,
 * asserting the token store, the client-local Set picks and the save boundary.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { TokensTitlebarActions } from '@/features/tokens/panel';
import { useActiveTokenSetStore } from '@/features/editor/core/stores/activeTokenSet';
import { renderWithDoc } from '../../../_test-utils';
import { addTestSet } from '../../../_tokenTestUtils';
import { pickFiles as hostPickFiles } from '../../../_setup/clientHost';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));

import { saveFile } from '@/platform/saveFile';

function seed(doc: WorkspaceDoc) {
  addTestSet(doc.tokenStore, {
    id: 'core',
    name: 'Core',
    tokens: {
      'color.brand': {
        name: 'color.brand',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      },
    },
  });
  addTestSet(doc.tokenStore, { id: 'acme', name: 'Acme', tokens: {} });
}

async function openMenu(onPinToCanvas = vi.fn()) {
  const handle = await renderWithDoc(
    <TokensTitlebarActions onPinToCanvas={onPinToCanvas} />,
    { setup: seed },
  );
  await handle.user.click(
    screen.getByRole('button', { name: 'More token options' }),
  );
  return handle;
}

beforeEach(() => {
  vi.mocked(saveFile).mockReset();
  vi.mocked(saveFile).mockResolvedValue('saved');
});

afterEach(() => {
  cleanup();
  clearAllToasts();
  useActiveTokenSetStore.setState(useActiveTokenSetStore.getInitialState());
});

describe('Tokens titlebar actions', () => {
  it('pins the Tokens to the canvas', async () => {
    const onPin = vi.fn();
    const { user } = await renderWithDoc(
      <TokensTitlebarActions onPinToCanvas={onPin} />,
    );

    await user.click(screen.getByRole('button', { name: 'Pin to canvas' }));

    expect(onPin).toHaveBeenCalledTimes(1);
  });

  it('offers exactly the stage-1 entries', async () => {
    await openMenu();

    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Import', 'Export', 'JSON view', 'Manage sets', 'Manage themes']);
  });

  it('Export writes the canonical Token store', async () => {
    const { user } = await openMenu();

    await user.click(screen.getByRole('menuitem', { name: 'Export' }));

    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveFile).mock.calls[0]![1]).toBe('tokens.crystal.json');
  });

  it('JSON view shows the narrowed Set', async () => {
    useActiveTokenSetStore.getState().filter('core');
    const { user } = await openMenu();

    await user.click(screen.getByRole('menuitem', { name: 'JSON view' }));

    const dialog = await screen.findByRole('dialog', { name: 'Token JSON' });
    expect(within(dialog).getByText(/Core — DTCG JSON/)).toBeTruthy();
    const rendered = within(dialog).getByText(/\$value/).textContent ?? '';
    expect(JSON.parse(rendered)).toEqual({
      color: { brand: { $value: '#ff0000', $type: 'color' } },
    });
  });

  it('JSON view reports a path conflict rather than rendering a partial tree', async () => {
    const { user } = await renderWithDoc(
      <TokensTitlebarActions onPinToCanvas={vi.fn()} />,
      {
        setup: (doc) =>
          addTestSet(doc.tokenStore, {
            id: 'core',
            name: 'Core',
            tokens: {
              'color.brand': {
                name: 'color.brand',
                type: 'color',
                value: { type: 'color', source: '#ff0000ff' },
              },
              'color.brand.hover': {
                name: 'color.brand.hover',
                type: 'color',
                value: { type: 'color', source: '#00ff00ff' },
              },
            },
          }),
      },
    );
    await user.click(
      screen.getByRole('button', { name: 'More token options' }),
    );
    await user.click(screen.getByRole('menuitem', { name: 'JSON view' }));

    const dialog = await screen.findByRole('dialog', { name: 'Token JSON' });
    expect(
      within(dialog).getByText(/cannot be shown as DTCG JSON/i),
    ).toBeTruthy();
    expect(within(dialog).getByText('color.brand.hover')).toBeTruthy();
    expect(within(dialog).getByText('color.brand')).toBeTruthy();
    // …and no JSON the user could mistake for a complete export.
    expect(within(dialog).queryByText(/\$value/)).toBeNull();
  });

  it('Manage sets hosts the Set list; a row narrows the list to that Set', async () => {
    const { user } = await openMenu();

    await user.click(screen.getByRole('menuitem', { name: 'Manage sets' }));

    const dialog = await screen.findByRole('dialog', { name: 'Manage sets' });
    expect(
      within(dialog).getByRole('button', { name: 'Add token set' }),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Acme' }));
    expect(useActiveTokenSetStore.getState().filterSetId).toBe('acme');
    expect(useActiveTokenSetStore.getState().pickedSetId).toBe('acme');
  });

  it('Manage themes opens Manage themes', async () => {
    const { user } = await openMenu();

    await user.click(screen.getByRole('menuitem', { name: 'Manage themes' }));

    expect(
      await screen.findByRole('dialog', { name: 'Manage themes' }),
    ).toBeTruthy();
  });

  it('Import opens the file picker, previews the file and replaces the store on Replace', async () => {
    const file = new File(
      [
        JSON.stringify({
          kind: 'crystal-token-store',
          schemaVersion: 1,
          tokens: {},
          tokenSets: { imported: { id: 'imported', name: 'Imported' } },
          themes: {},
          themeGroups: {},
          activeThemes: {},
          tokenSetOrder: ['imported'],
          tokenSetStatuses: { imported: 'enabled' },
        }),
      ],
      'tokens.crystal.json',
      { type: 'application/json' },
    );
    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [
        {
          name: file.name,
          size: file.size,
          mediaType: file.type,
          toFile: async () => file,
        },
      ],
    });
    const { user, doc } = await openMenu();

    await user.click(screen.getByRole('menuitem', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import tokens' });
    expect(doc.tokenStore.getSetOrder()).not.toEqual(['imported']);
    await user.click(within(dialog).getByRole('button', { name: 'Replace' }));

    await waitFor(() =>
      expect(doc.tokenStore.getSetOrder()).toEqual(['imported']),
    );
  });

  it('reports a rejected import as a toast, leaving the store alone', async () => {
    const file = new File(['{ not json'], 'broken.json', {
      type: 'application/json',
    });
    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [
        {
          name: file.name,
          size: file.size,
          mediaType: file.type,
          toFile: async () => file,
        },
      ],
    });
    const { user, doc } = await openMenu();

    await user.click(screen.getByRole('menuitem', { name: 'Import' }));

    await waitFor(() => {
      const [toast] = getToastsSnapshot();
      expect(toast?.error).toBe(true);
      expect(toast?.message).toContain('broken.json');
    });
    expect(doc.tokenStore.getSetOrder()).toEqual(['core', 'acme']);
  });
});
