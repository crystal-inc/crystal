import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { AtomicError } from '@repo/workspace';
import { insertStarterKit } from '@/features/tokens/shared/operations/starterKit';
import { renderTokensPanel } from '../_tokensPanelHarness';
import { pickFiles as hostPickFiles } from '../../../_setup/clientHost';

vi.mock(
  '@/features/tokens/shared/operations/starterKit',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('@/features/tokens/shared/operations/starterKit')
      >();
    return { ...actual, insertStarterKit: vi.fn(actual.insertStarterKit) };
  },
);

afterEach(() => {
  cleanup();
  clearAllToasts();
  vi.mocked(insertStarterKit).mockClear();
});

function tokenCount(
  doc: Awaited<ReturnType<typeof renderTokensPanel>>['doc'],
): number {
  return [...doc.tokenStore.getSets().values()].reduce(
    (sum, set) => sum + set.tokens.size,
    0,
  );
}

async function chooseBasics(
  user: Awaited<ReturnType<typeof renderTokensPanel>>['user'],
) {
  await user.click(
    screen.getByRole('button', { name: 'Add tokens from a preset' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Add Crystal Basics tokens' }),
  );
}

describe('Tokens panel — empty state', () => {
  it.each([
    ['Tailwind', 'Tailwind'],
    ['Radix Colors', 'Radix Colors / Light'],
    ['shadcn/ui', 'shadcn/ui / Light'],
  ])('inserts the selected %s preset', async (name, setName) => {
    const { user, doc } = await renderTokensPanel();
    await user.click(
      screen.getByRole('button', { name: 'Add tokens from a preset' }),
    );
    await user.click(
      await screen.findByRole('button', { name: `Add ${name} tokens` }),
    );
    await waitFor(() =>
      expect(
        [...doc.tokenStore.getSets().values()].map((set) => set.name),
      ).toContain(setName),
    );
    expect(screen.queryByRole('region', { name: 'Token presets' })).toBeNull();
  });

  it('shows a separate preset view and returns to token creation without changing the document', async () => {
    const { user, doc } = await renderTokensPanel();
    await user.click(
      screen.getByRole('button', { name: 'Add tokens from a preset' }),
    );
    expect(
      await screen.findByRole('region', { name: 'Token presets' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Create first token' }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add tokens from a preset' }),
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Import tokens' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export tokens' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
    for (const name of [
      'Crystal Basics',
      'Tailwind',
      'Radix Colors',
      'shadcn/ui',
    ]) {
      expect(
        screen.getByRole('button', { name: `Add ${name} tokens` }),
      ).toBeTruthy();
    }
    expect(tokenCount(doc)).toBe(0);
    await user.click(
      screen.getByRole('button', { name: 'Back to token creation' }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: 'Token presets' }),
      ).toBeNull(),
    );
    expect(
      screen.getByRole('button', { name: 'Create first token' }),
    ).toBeTruthy();
    const presetButton = screen.getByRole('button', {
      name: 'Add tokens from a preset',
    });
    expect(presetButton).toBe(document.activeElement);
    await user.click(presetButton);
    expect(
      await screen.findByRole('region', { name: 'Token presets' }),
    ).toBeTruthy();
    // The back button takes focus and shows its tooltip (3599aa1db); the first
    // Escape dismisses that hint, the next leaves the presets.
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Back to token creation' }),
    );
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe(
      'Back to token creation',
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull();
    expect(screen.getByRole('region', { name: 'Token presets' })).toBeTruthy();
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Add Crystal Basics tokens' }),
    );
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Token presets' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Add tokens from a preset' }),
    );
    expect(tokenCount(doc)).toBe(0);
  });

  it('explains tokens and offers creation, presets and header file actions', async () => {
    await renderTokensPanel();
    expect(screen.getByText(/Tokens are named values/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Create first token' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import tokens' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Add tokens from a preset' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('searchbox', { name: 'Search tokens' }),
    ).toBeNull();
  });

  it('opens the editor from "Create first token"', async () => {
    const { user } = await renderTokensPanel();
    await user.click(
      screen.getByRole('button', { name: 'Create first token' }),
    );
    expect(
      await screen.findByRole('dialog', { name: 'New Token' }),
    ).toBeTruthy();
  });

  it('inserts the starter kit as ONE undoable action', async () => {
    const { user, doc } = await renderTokensPanel();
    await chooseBasics(user);
    await waitFor(() => expect(tokenCount(doc)).toBeGreaterThan(10));
    expect(await screen.findByRole('group', { name: 'Themes' })).toBeTruthy();

    await act(async () => {
      doc.undo.undo();
    });
    expect(tokenCount(doc)).toBe(0);
    expect(doc.tokenStore.getTokenThemeGroups().size).toBe(0);
  });

  it('reports a starter kit insert that throws instead of failing silently', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(insertStarterKit).mockRejectedValueOnce(
      new AtomicError('Import Tokens', new Error('boom'), true),
    );
    const { user, doc } = await renderTokensPanel();
    await chooseBasics(user);
    await waitFor(() =>
      expect(getToastsSnapshot().at(-1)).toMatchObject({ severity: 'error' }),
    );
    expect(tokenCount(doc)).toBe(0);
    logged.mockRestore();
  });

  it('ignores clicks while the starter kit is being inserted', async () => {
    let finish!: (value: { readonly ok: true }) => void;
    vi.mocked(insertStarterKit).mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const { user } = await renderTokensPanel();
    await user.click(
      screen.getByRole('button', { name: 'Add tokens from a preset' }),
    );
    const button = await screen.findByRole('button', {
      name: 'Add Crystal Basics tokens',
    });
    await user.click(button);
    await user.click(button);
    expect(insertStarterKit).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: true }));
    expect(getToastsSnapshot().at(-1)?.message).toBe(
      'Crystal Basics tokens added',
    );
  });

  it('opens the import preview from "Import"', async () => {
    const file = new File(
      [
        JSON.stringify({
          color: { primary: { $value: '#ff0000', $type: 'color' } },
        }),
      ],
      'brand.json',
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
    const { user } = await renderTokensPanel();
    await user.click(screen.getByRole('button', { name: 'Import tokens' }));
    expect(
      await screen.findByRole('dialog', { name: 'Import tokens' }),
    ).toBeTruthy();
    expect(screen.getByText('+1 token, 1 set, 0 theme groups')).toBeTruthy();
  });
});
