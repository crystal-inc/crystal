import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { renderTokensPanel } from '../_tokensPanelHarness';

afterEach(cleanup);

function tokenCount(
  doc: Awaited<ReturnType<typeof renderTokensPanel>>['doc'],
): number {
  return [...doc.tokenStore.getSets().values()].reduce(
    (sum, set) => sum + set.tokens.size,
    0,
  );
}

describe('Tokens panel — empty state', () => {
  it('explains tokens and offers three ways to start', async () => {
    await renderTokensPanel();
    expect(screen.getByText(/Tokens are named values/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create first token' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Insert starter kit' })).toBeTruthy();
    expect(screen.queryByRole('searchbox', { name: 'Search tokens' })).toBeNull();
  });

  it('opens the editor from "Create first token"', async () => {
    const { user } = await renderTokensPanel();
    await user.click(screen.getByRole('button', { name: 'Create first token' }));
    expect(await screen.findByRole('dialog', { name: 'New Token' })).toBeTruthy();
  });

  it('inserts the starter kit as ONE undoable action', async () => {
    const { user, doc } = await renderTokensPanel();
    await user.click(screen.getByRole('button', { name: 'Insert starter kit' }));
    await waitFor(() => expect(tokenCount(doc)).toBeGreaterThan(10));
    expect(await screen.findByRole('group', { name: 'Mode' })).toBeTruthy();

    await act(async () => {
      doc.undo.undo();
    });
    expect(tokenCount(doc)).toBe(0);
    expect(doc.tokenStore.getTokenThemeGroups().size).toBe(0);
  });
});
