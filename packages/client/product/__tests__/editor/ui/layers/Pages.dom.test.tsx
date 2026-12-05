import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { Layers } from '@/features/editor/ui/layers';
import { usePageStrip } from '@/features/editor/core/hooks/usePageGroups';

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

function StripNames() {
  const { entries } = usePageStrip();
  const names = entries.flatMap((entry) =>
    entry.kind === 'page' ? [entry.page.name] : entry.pages.map((p) => p.name),
  );
  return <output aria-label='Strip'>{names.join(',')}</output>;
}

describe('the page strip with a library page', () => {
  it('leaves the library page out, even inside a group', async () => {
    await renderWithDoc(<StripNames />, {
      setup: (doc) => {
        const library = doc.ensureLibraryPage();
        // An older client sees an ordinary page and may group it.
        const groups = (doc as unknown as { _pageGroups: { addGroup(n: string, c: string, ids: string[], pages: unknown): string } })._pageGroups;
        groups.addGroup('G', 'blue', [doc.getUserPages()[0]!.id, library], doc.getPages());
      },
    });
    expect((await screen.findByLabelText('Strip')).textContent).toBe('Page 1');
  });
});
