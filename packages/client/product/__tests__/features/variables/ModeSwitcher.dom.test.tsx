import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ModeSwitcher } from '@/features/variables/mode-switcher/components/ModeSwitcher';
import { renderWithDoc } from '../../_test-utils';

describe('ModeSwitcher', () => {
  afterEach(cleanup);

  it('restores pointer interaction inside the transparent editor top bar and changes mode', async () => {
    const { doc } = await renderWithDoc(<ModeSwitcher />, {
      setup: (workspace) => {
        workspace.variableStore.addVariableMode({
          id: 'mode-light',
          name: 'Light',
          group: 'Theme',
          selectedSets: [],
        });
        workspace.variableStore.addVariableMode({
          id: 'mode-dark',
          name: 'Dark',
          group: 'Theme',
          selectedSets: [],
        });
        workspace.variableStore.addVariableCollection({
          id: 'themes',
          name: 'Themes',
          modeIds: ['mode-light', 'mode-dark'],
        });
      },
    });

    const select = screen.getByRole('combobox');
    const switcher = screen.getByText('Themes:').parentElement?.parentElement;

    expect(switcher?.classList.contains('pointer-events-auto')).toBe(true);

    fireEvent.change(select, { target: { value: 'mode-dark' } });

    await waitFor(() => {
      expect(doc.variableStore.getActiveVariableModes().get('themes')).toBe('mode-dark');
    });
    expect((select as HTMLSelectElement).value).toBe('mode-dark');
  });
});
