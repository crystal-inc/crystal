/**
 * Chrome + edit-popup behaviour of the Tokens left panel.
 *
 * The panel's information architecture (Themes / Token Sets / registry type
 * catalog) is covered by `TokensPanel.dom.test.tsx`, and its Token CRUD by
 * `TokensPanelCrud.dom.test.tsx`. This file keeps the surface's own chrome
 * contract, which those do not touch: that the panel carries NO header of its
 * own — the shell names and closes it — and the beside-panel edit popup's
 * re-target behaviour.
 *
 * Trophy-style: a real `WorkspaceDoc` via `renderWithDoc`, driven the way a user
 * would, asserting the token store rather than callback spies.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { screen, cleanup, act } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';
import type { Token } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { TokensView } from '@/features/tokens/panel';
import { renderWithDoc } from '../../_test-utils';
import { getTestToken, setTestToken } from '../../_tokenTestUtils';

/**
 * The active Set the view picks is the FIRST Set in cascade order. Fresh
 * documents intentionally have no Sets, so this fixture creates one.
 */
let activeSetId = '';

function seedSet(doc: WorkspaceDoc) {
  activeSetId = 'tokens-view-set';
  doc.tokenStore.addSet({ id: activeSetId, name: 'Core', tokens: {} });
  setTestToken(doc.tokenStore, activeSetId, 'color.brand', {
    name: 'color.brand',
    type: 'color',
    value: { type: 'color', source: '#ff0000ff' },
  } satisfies Token);
}

function renderView() {
  return renderWithDoc(<TokensView />, { setup: seedSet });
}

/**
 * Open the EDIT popup for the seeded `brand` Token. `TokenList` surfaces
 * edit through the row's right-click context menu "Edit…" item (a left-click
 * applies the Token to the current canvas selection, not opens edit).
 */
async function openEditForBrand(user: ReturnType<typeof userEvent.setup>) {
  const row = screen.getByRole('button', { name: /^brand/ });
  await user.pointer({ keys: '[MouseRight]', target: row });
  await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
}

async function openEditForRenamed(user: ReturnType<typeof userEvent.setup>) {
  const row = await screen.findByRole('button', { name: /^renamed/ });
  await user.pointer({ keys: '[MouseRight]', target: row });
  await user.click(await screen.findByRole('menuitem', { name: /^Edit/ }));
}

describe('Tokens panel — chrome + beside-panel edit popup', () => {
  afterEach(() => cleanup());

  it('opens straight on the list, with no header of its own', async () => {
    await renderView();

    expect(screen.getByRole('button', { name: /^brand/ })).toBeTruthy();
    // There is no in-card drill-down anymore → never a Back button.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    // The surface is named by the shell titlebar above it, and closed by the
    // shell's own panel toggle beside that name. The panel repeating either
    // would be a second control for one act.
    expect(screen.queryByRole('heading', { name: 'Tokens' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    // The floating manager is gone; nothing pops the panel out any more.
    expect(screen.queryByRole('button', { name: 'Open in manager' })).toBeNull();
  });

  /**
   * The panel stacks ~20 sections — Themes, Token Sets, and one per registry
   * type — and a hairline under each turns that into a ladder of rules. Every
   * section here opts out of the shared `Section` separator.
   *
   * This asserts the DOM contract (no section renders the separator
   * declaration), not a rendered rule: jsdom computes no layout, so it makes
   * no claim about what the panel looks like.
   */
  it('stacks its sections without separator rules', async () => {
    const { container } = await renderView();

    // Sanity: the panel's contents are up, so a zero count below means "opted
    // out" rather than "nothing rendered". Themes is no longer a Section — it
    // is one row with no header of its own — so its control stands in for it.
    expect(screen.getByRole('combobox', { name: 'Active themes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Token sets' })).toBeTruthy();
    expect(
      container.querySelectorAll('[style*="--panel-separator"]'),
    ).toHaveLength(0);
  });

  /**
   * Creation is per type group: every group header carries a `+` that seeds
   * the create form with that group's type. The list-level "New token" row
   * that used to sit above the list was a second, type-less route to the same
   * form, so the panel no longer offers one.
   *
   * The popup contract it used to carry lives on here, driven by the group
   * action that replaced it.
   */
  it('creates from a type group — no list-level "New token" row', async () => {
    const { user } = await renderView();

    expect(screen.queryByRole('button', { name: /New token/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Add Color token' }));

    expect(await screen.findByRole('dialog')).toBeTruthy();
    // The popup is the create form, not an in-card screen.
    expect(await screen.findByText('New Token')).toBeTruthy();
  });

  it('edit flow: right-click a row → Edit… → the popup opens populated with the Token name', async () => {
    const { user } = await renderView();

    await openEditForBrand(user);

    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(await screen.findByText('Edit Token')).toBeTruthy();
    const nameInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(nameInput.value).toBe('color.brand');
  });

  it('remounts a stale draft when the same Token is edited again at its remotely moved path', async () => {
    const { user, doc } = await renderView();
    await openEditForBrand(user);
    await user.type(screen.getByLabelText('Description'), 'stale local draft');

    const tokenId = getTestToken(doc.tokenStore, activeSetId, 'color.brand')?.id;
    if (!tokenId) throw new Error('Seeded Token is missing its ID');
    act(() => {
      const moved = doc.tokenStore.moveToken({
        tokenId,
        expectedSource: { setId: activeSetId, path: 'color.brand' },
        destination: { setId: activeSetId, path: 'color.renamed' },
      });
      expect(moved.ok).toBe(true);
    });

    expect(screen.getByRole('alert').textContent).toMatch(/moved|changed/i);
    await openEditForRenamed(user);

    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('color.renamed');
    expect((screen.getByLabelText('Description') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
