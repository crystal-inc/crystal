import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { Layers } from '@/features/editor/ui/layers';
import { usePageStrip } from '@/features/editor/core/hooks/usePageGroups';

afterEach(cleanup);

function StripNames() {
  const { entries } = usePageStrip();
  const names = entries.flatMap((entry) =>
    entry.kind === 'page' ? [entry.page.name] : entry.pages.map((p) => p.name),
  );
  return <output aria-label='Strip'>{names.join(',')}</output>;
}

it('skips the hidden library in the page list and strip, and adds a user page without inline rename', async () => {
  const { user } = await renderWithDoc(
    <Layers.Provider>
      <Layers.AddPageButton />
      <Layers.Pages />
      <StripNames />
    </Layers.Provider>,
    {
      setup: (doc) => {
        const library = doc.ensureLibraryPage();
        // An older client sees an ordinary library page and may group it.
        const groups = (
          doc as unknown as {
            _pageGroups: {
              addGroup(
                name: string,
                color: string,
                ids: string[],
                pages: unknown,
              ): string;
            };
          }
        )._pageGroups;
        groups.addGroup(
          'G',
          'blue',
          [doc.getUserPages()[0]!.id, library],
          doc.getPages(),
        );
      },
    },
  );

  expect(await screen.findByRole('button', { name: 'Page 1' })).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'Library components' }),
  ).toBeNull();
  expect(screen.getByLabelText('Strip').textContent).toBe('Page 1');

  await user.click(screen.getByRole('button', { name: 'Add page' }));
  expect(await screen.findByRole('button', { name: 'Page 2' })).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
});
