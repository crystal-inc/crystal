import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { Layers } from '@/features/editor/ui/layers';

afterEach(cleanup);

describe('Layers pages', () => {
  it('adds a page without opening inline rename', async () => {
    const { user } = await renderWithDoc(
      <Layers.Provider>
        <Layers.AddPageButton />
        <Layers.Pages />
      </Layers.Provider>,
    );

    await user.click(screen.getByRole('button', { name: 'Add page' }));

    expect(
      await screen.findByRole('button', { name: 'Page 2' }),
    ).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('Layers pages with a library page', () => {
  it('lists only the pages a user works on', async () => {
    await renderWithDoc(
      <Layers.Provider>
        <Layers.Pages />
      </Layers.Provider>,
      {
        setup: (doc) => {
          doc.ensureLibraryPage();
        },
      },
    );

    expect(await screen.findByRole('button', { name: 'Page 1' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Library components' }),
    ).toBeNull();
  });
});
