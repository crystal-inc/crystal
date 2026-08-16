import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ThemeSwitcher } from '@/features/tokens/theme-switcher/components/ThemeSwitcher';
import { renderWithDoc } from '../../_test-utils';

describe('ThemeSwitcher', () => {
  afterEach(cleanup);

  it('restores pointer interaction inside the transparent editor top bar and changes mode', async () => {
    const { doc } = await renderWithDoc(<ThemeSwitcher />, {
      setup: (workspace) => {
        workspace.tokenStore.addTheme({
          id: 'mode-light',
          name: 'Light',
          groupId: 'themes',
          sets: [],
        });
        workspace.tokenStore.addTheme({
          id: 'mode-dark',
          name: 'Dark',
          groupId: 'themes',
          sets: [],
        });
        workspace.tokenStore.addThemeGroup({
          id: 'themes',
          name: 'Themes',
          themeIds: ['mode-light', 'mode-dark'],
        });
      },
    });

    const select = screen.getByRole('combobox');
    const switcher = screen.getByText('Themes:').parentElement?.parentElement;

    expect(switcher?.classList.contains('pointer-events-auto')).toBe(true);

    fireEvent.change(select, { target: { value: 'mode-dark' } });

    await waitFor(() => {
      expect(doc.tokenStore.getActiveThemes().get('themes')).toBe('mode-dark');
    });
    expect((select as HTMLSelectElement).value).toBe('mode-dark');
  });
});
