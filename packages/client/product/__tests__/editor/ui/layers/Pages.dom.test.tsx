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
      await screen.findByRole('button', { name: 'Untitled' }),
    ).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
