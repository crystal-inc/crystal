import { cleanup, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { renderTopBar, strip } from './_topBarPagesHarness';

/** Lay each tab slot out 120px apart on a 30px row, by its place in the strip. */
beforeEach(() => {
  const real = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      const slot = this.closest<HTMLElement>('.editor-tab-slot');
      if (!slot) return real.call(this);
      const slots = Array.from(
        document.querySelectorAll<HTMLElement>('.editor-tab-slot'),
      );
      const left = slots.indexOf(slot) * 120;
      return {
        left,
        right: left + 100,
        width: 100,
        top: 0,
        bottom: 30,
        height: 30,
        x: left,
        y: 0,
      } as DOMRect;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useActivePageStore.setState({ activePageId: null });
});

it('reorders the document pages by dragging a tab along the strip', async () => {
  const { user, doc } = await renderTopBar({
    setup: (doc) => void doc.addPage('Page 2'),
  });
  await user.pointer([
    {
      keys: '[MouseLeft>]',
      target: within(strip()).getByRole('tab', { name: 'Page 1' }),
      coords: { clientX: 50, clientY: 15 },
    },
    { coords: { clientX: 70, clientY: 15 } },
    { coords: { clientX: 200, clientY: 15 } },
    { keys: '[/MouseLeft]', coords: { clientX: 200, clientY: 15 } },
  ]);

  await waitFor(() =>
    expect(doc.getPages().map((page) => page.name)).toEqual([
      'Page 2',
      'Page 1',
    ]),
  );
});
