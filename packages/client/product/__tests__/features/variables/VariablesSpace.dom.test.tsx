import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { VariablesSpace } from '@/features/variables/space';
import { renderWithDoc } from '../../_test-utils';
import { addTestSet } from '../../_variableTestUtils';

afterEach(cleanup);

async function renderSpace() {
  return renderWithDoc(<VariablesSpace />, {
    setup: (doc) => {
      addTestSet(doc.variableStore, {
        id: 'colors-set',
        name: 'Colors',
        variables: {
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

describe('<VariablesSpace>', () => {
  it('keeps the deep surface the dialog had', async () => {
    await renderSpace();

    expect(
      screen.getByRole('searchbox', { name: 'Search variables' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy();
    expect(screen.getByText('Colors')).toBeTruthy();
  });

  it('drops the chrome that only a floating dialog needs', async () => {
    await renderSpace();

    for (const name of ['Minimize', 'Close', 'Expand']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });

  it('uses one opaque app surface behind the header and split panes', async () => {
    await renderSpace();

    const title = screen.getByText('Variables');
    const root = title.parentElement?.parentElement;
    const header = title.parentElement;
    const sets = screen.getByText('Sets').parentElement?.parentElement;
    const detail = screen.getByRole('searchbox', {
      name: 'Search variables',
    }).parentElement?.parentElement?.parentElement;

    for (const surface of [root, header, sets, detail]) {
      expect(surface?.style.background).toBe('var(--app-surface-bg)');
    }
  });
});
