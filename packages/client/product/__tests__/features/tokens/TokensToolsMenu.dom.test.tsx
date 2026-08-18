/**
 * The Tokens panel's floating tools button (CRY-128).
 *
 * The panel is meant to become the ONE Tokens surface, so the functions that
 * live only in the advanced manager today collect under a single control pinned
 * to the panel's bottom-right corner — Penpot's "TOOLS" button.
 *
 * Three of the four entries ship working: Export goes through `exportTokens` →
 * `saveFile`, Import through the hidden file input → `importTokens`, and JSON
 * view opens the DTCG projection of the selected Set in a modal. Settings is
 * deliberately inert — its host does not exist yet — and the contract is that it
 * is DISABLED, not merely handler-less (a control that looks live and does
 * nothing is the defect this replaces).
 *
 * Trophy-style: a real `WorkspaceDoc`, driven the way a user drives it, asserting
 * the token store and the save boundary rather than callback spies.
 *
 * The surface is the canvas zoom control's — a popover of plain buttons — so the
 * rows are queried as BUTTONS rather than as `menuitem`s. That is the same
 * guarantee against the role they now truly have: each entry is present, named,
 * and carries a real DOM `disabled` state or not. The rebuild's cost is stated
 * on the component and re-asserted below: the entries are individually tabbable
 * instead of one roving-tabindex list, and the trigger says `haspopup=dialog`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceDoc } from '@repo/workspace';
import { clearAllToasts, getToastsSnapshot } from '@repo/ui-kit/feedback/notify';
import { renderTokensPanel } from './_tokensPanelHarness';
import { addTestSet } from '../../_tokenTestUtils';

vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));

import { saveFile } from '@/platform/saveFile';

function seedSet(doc: WorkspaceDoc) {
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
}

/** Render the panel and open the tools menu, the way every case starts. */
async function openToolsMenu() {
  const handle = await renderTokensPanel({ setup: seedSet });
  await handle.user.click(screen.getByRole('button', { name: 'Tools' }));
  return handle;
}

function toolsEntry(name: string): HTMLButtonElement {
  return screen.getByRole('button', { name }) as HTMLButtonElement;
}

describe('Tokens panel — tools menu', () => {
  beforeEach(() => {
    vi.mocked(saveFile).mockResolvedValue('saved');
  });

  afterEach(() => {
    cleanup();
    clearAllToasts();
    vi.restoreAllMocks();
    vi.mocked(saveFile).mockReset();
  });

  it('offers a tools button that opens Import / Export / JSON view / Settings', async () => {
    const { user } = await renderTokensPanel({ setup: seedSet });

    const tools = screen.getByRole('button', { name: 'Tools' });
    // Closed until asked for — the surface is not painted alongside the button.
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
    expect(tools.getAttribute('aria-expanded')).toBe('false');

    await user.click(tools);

    expect(toolsEntry('Import')).toBeTruthy();
    expect(toolsEntry('Export')).toBeTruthy();
    expect(toolsEntry('JSON view')).toBeTruthy();
    expect(toolsEntry('Settings')).toBeTruthy();
    expect(tools.getAttribute('aria-expanded')).toBe('true');
  });

  it('shows Settings as genuinely disabled, not inert-but-clickable', async () => {
    await openToolsMenu();

    // The three that ship working.
    expect(toolsEntry('Import').disabled).toBe(false);
    expect(toolsEntry('Export').disabled).toBe(false);
    expect(toolsEntry('JSON view').disabled).toBe(false);
    // The deferred one carries the DOM disabled state, so a pointer, the
    // keyboard and assistive tech all agree the entry is unavailable.
    expect(toolsEntry('Settings').disabled).toBe(true);
  });

  /**
   * JSON view is the first of the manager's functions to land on the panel. It
   * shows the SELECTED Set — the one the list below the tools button is showing
   * — projected onto its DTCG document, in a modal over the editor.
   */
  it('JSON view opens the selected Set as its DTCG document', async () => {
    const { user } = await openToolsMenu();

    await user.click(toolsEntry('JSON view'));

    const dialog = await screen.findByRole('dialog', { name: 'Token JSON' });
    expect(within(dialog).getByText(/Core — DTCG JSON/)).toBeTruthy();
    const rendered = within(dialog).getByText(/\$value/).textContent ?? '';
    expect(JSON.parse(rendered)).toEqual({
      color: { brand: { $value: '#ff0000', $type: 'color' } },
    });

    // Picking a tool collapses the tools surface, like every other entry.
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Token JSON' })).toBeNull(),
    );
  });

  /**
   * A Set holding `color.brand` beside `color.brand.hover` is legal authoring
   * and inexpressible as DTCG. The view must REPORT that, naming both paths —
   * rendering the half that fits would hand the user an incomplete export they
   * could copy out believing it complete.
   */
  it('JSON view reports a path conflict rather than rendering a partial tree', async () => {
    const handle = await renderTokensPanel({
      setup: (doc) => {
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
        });
      },
    });
    await handle.user.click(screen.getByRole('button', { name: 'Tools' }));
    await handle.user.click(toolsEntry('JSON view'));

    const dialog = await screen.findByRole('dialog', { name: 'Token JSON' });
    expect(
      within(dialog).getByText(/cannot be shown as DTCG JSON/i),
    ).toBeTruthy();
    expect(within(dialog).getByText('color.brand.hover')).toBeTruthy();
    expect(within(dialog).getByText('color.brand')).toBeTruthy();
    // …and no JSON the user could mistake for a complete export.
    expect(within(dialog).queryByText(/\$value/)).toBeNull();
  });

  /**
   * The rebuild onto the zoom control's popover surface traded `role="menu"`
   * and its roving tabindex for a plainer contract, and that trade is a claim
   * about the product, not an implementation detail — so it is asserted rather
   * than left to be discovered. Each entry is its own tab stop and reachable by
   * the keyboard; the trigger still announces that it opens something.
   */
  it('keeps every entry keyboard-reachable and announces the trigger as a popup', async () => {
    await openToolsMenu();

    const tools = screen.getByRole('button', { name: 'Tools' });
    expect(tools.getAttribute('aria-haspopup')).toBe('dialog');
    expect(tools.getAttribute('aria-controls')).toBe(
      screen.getByRole('region', { name: 'Token tools' }).id,
    );

    // No entry is removed from the tab order — a popover of buttons has no
    // roving tabindex to step through the list for the user.
    for (const name of ['Import', 'Export', 'JSON view', 'Settings']) {
      expect(toolsEntry(name).getAttribute('tabindex')).toBeNull();
    }
  });

  it('dismisses on Escape without acting', async () => {
    const { user } = await openToolsMenu();

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Import' })).toBeNull(),
    );
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('Export writes the canonical Token store through the existing save boundary', async () => {
    const { user } = await openToolsMenu();

    await user.click(toolsEntry('Export'));

    await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    const [payload, filename] = vi.mocked(saveFile).mock.calls[0]!;
    expect(filename).toBe('tokens.crystal.json');
    const written = JSON.parse(payload as string) as {
      kind: string;
      tokenSets: Record<string, { name: string }>;
    };
    expect(written.kind).toBe('crystal-token-store');
    expect(written.tokenSets['core']?.name).toBe('Core');
  });

  it('Import opens the file picker and replaces the store from the chosen file', async () => {
    const pickerOpened = vi.spyOn(HTMLInputElement.prototype, 'click');
    const { user, container, doc } = await openToolsMenu();

    await user.click(toolsEntry('Import'));

    expect(pickerOpened).toHaveBeenCalled();

    const picker = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!picker) throw new Error('The panel renders no file picker for Import');
    await userEvent.upload(
      picker,
      new File(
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
      ),
    );

    await waitFor(() => expect(doc.tokenStore.getSetOrder()).toEqual(['imported']));
  });

  /**
   * A rejected import reports through the editor's own notification channel,
   * like every other failed action here — not through `alert()`, which blocks
   * the tab, cannot be styled or dismissed with the rest of the UI, and is the
   * one failure surface the product does not otherwise use.
   */
  it('reports a rejected import as a toast, leaving the store alone', async () => {
    const alerted = vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { user, container, doc } = await openToolsMenu();

    await user.click(toolsEntry('Import'));

    const picker = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!picker) throw new Error('The panel renders no file picker for Import');
    await userEvent.upload(
      picker,
      new File(['{ not json'], 'broken.json', { type: 'application/json' }),
    );

    await waitFor(() => {
      const [toast] = getToastsSnapshot();
      expect(toast?.error).toBe(true);
      expect(toast?.message).toContain('broken.json');
    });
    expect(alerted).not.toHaveBeenCalled();
    // The rejection left the seeded Set exactly where it was.
    expect(doc.tokenStore.getSetOrder()).toEqual(['core']);
  });
});
