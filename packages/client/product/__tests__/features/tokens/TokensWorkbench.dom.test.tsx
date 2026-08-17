import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TokensWorkbench } from '@/features/tokens/manager/components/TokensWorkbench';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet } from '../../_tokenTestUtils';

afterEach(cleanup);

async function renderWorkbench() {
  return renderWithDoc(<TokensWorkbench />, {
    setup: (doc) => {
      addTestSet(doc.tokenStore, {
        id: 'colors-set',
        name: 'Colors',
        tokens: {
          'brand.primary': {
            name: 'brand.primary',
            type: 'color',
            value: { type: 'color', source: '#ff0000' },
          },
        },
      });
    },
  });
}

describe('<TokensWorkbench>', () => {
  it('carries the advanced chrome the basic panel does not', async () => {
    await renderWorkbench();

    expect(
      screen.getByRole('searchbox', { name: 'Search Tokens' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
    expect(screen.getByText('Colors')).toBeTruthy();
  });

  /**
   * §10.2 requires the same actions on both Tokens surfaces, and both now take
   * creation from one shared unit — so the manager's trigger has to be pinned
   * too, or half of that unit ships unexecuted.
   */
  it('creates a Token Set from the sets sidebar', async () => {
    const { user, doc } = await renderWorkbench();

    await user.click(screen.getByRole('button', { name: 'Add set' }));
    const nameField = await screen.findByLabelText(/name/i);
    await user.click(nameField);
    await user.keyboard('semantic');
    await user.click(screen.getByRole('button', { name: /^Create/ }));

    await waitFor(() =>
      expect(
        [...doc.tokenStore.getSets().values()].map((set) => set.name),
      ).toContain('semantic'),
    );
    // The dialog closes and the new Set becomes the active one.
    expect(screen.queryByRole('button', { name: /^Create/ })).toBeNull();
  });

  it('drops the chrome that only a floating dialog needs', async () => {
    await renderWorkbench();

    for (const name of ['Minimize', 'Close', 'Expand']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('uses one opaque app surface behind the header and split panes', async () => {
    await renderWorkbench();

    const title = screen.getByText('Tokens');
    const root = title.parentElement?.parentElement;
    const header = title.parentElement;
    const sets = screen.getByText('Sets').parentElement?.parentElement;
    const detail = screen.getByRole('searchbox', {
      name: 'Search Tokens',
    }).parentElement?.parentElement?.parentElement;

    for (const surface of [root, header, sets, detail]) {
      expect(surface?.style.background).toBe('var(--app-surface-bg)');
    }
  });
});
