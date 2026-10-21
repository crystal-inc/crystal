import { act, cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { subscribeTabPalette } from '@/features/editor/core/editor-tabs/tabPalette';
import { renderTopBar, sideView, strip } from './_topBarPagesHarness';

afterEach(() => {
  cleanup();
  useActivePageStore.setState({ activePageId: null });
});
async function renderSplit() {
  const result = await renderTopBar();
  act(() => {
    result.space().open(sideView('docs', 'Agentic docs'));
    result.space().open(sideView('preview', 'Preview site'));
  });
  return result;
}

describe('side view navigation beside persistent tabs', () => {
  it('keeps a single main page tab and names the active side view in floating navigation', async () => {
    await renderSplit();
    expect(within(strip()).getAllByRole('tab')).toHaveLength(1);
    expect(
      within(strip()).getByRole('tab', { name: 'Page 1', selected: true }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Preview site' })).toBeTruthy();
    expect(
      within(strip()).queryByRole('tab', { name: /Side view|Split:/ }),
    ).toBeNull();
  });

  it('shows a trailing count for multiple side views without changing the tab name', async () => {
    await renderSplit();
    const tab = within(strip()).getByRole('tab', { name: 'Page 1' });
    const indicator = tab.parentElement?.querySelector('.tab-resource-icon');
    expect(indicator?.textContent).toBe('2');
  });

  it('lists every side view and switches through the floating navigation', async () => {
    const { user, space } = await renderSplit();
    await user.click(screen.getByRole('button', { name: 'Side views' }));
    const dialog = await screen.findByRole('dialog', { name: 'Side views' });
    expect(
      within(dialog)
        .getByRole('button', { name: 'Preview site' })
        .getAttribute('aria-current'),
    ).toBe('page');
    await user.click(
      within(dialog).getByRole('button', { name: 'Agentic docs' }),
    );
    expect(space().sidePane?.activeViewId).toBe('docs');
    expect(space().space.getFocusedViewId()).toBe('docs');
    expect(screen.queryByRole('dialog', { name: 'Side views' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Agentic docs' })).toBeTruthy();
  });

  it('closes one side view from the list and preserves the remaining view', async () => {
    const { user, space } = await renderSplit();
    await user.click(screen.getByRole('button', { name: 'Side views' }));
    const dialog = await screen.findByRole('dialog', { name: 'Side views' });
    await user.click(
      within(dialog).getByRole('button', { name: 'Close Preview site' }),
    );
    expect(
      space().sidePane?.tabs.map((tab) => tab.adapter.descriptor.viewId),
    ).toEqual(['docs']);
    expect(space().sidePane?.activeViewId).toBe('docs');
    const indicator = within(strip())
      .getByRole('tab', { name: 'Page 1' })
      .parentElement?.querySelector('.tab-resource-icon');
    expect(indicator?.textContent).toBe('');
    expect(indicator?.querySelector('svg')).toBeTruthy();
  });

  it('requests the side palette from the new side view control', async () => {
    const { user, space } = await renderSplit();
    const request = vi.fn();
    const release = subscribeTabPalette(request);
    try {
      await user.click(screen.getByRole('button', { name: 'New side view' }));
      expect(request).toHaveBeenCalledExactlyOnceWith('side');
      expect(space().sidePane?.tabs).toHaveLength(2);
    } finally {
      release();
    }
  });

  it('removes the floating navigation after the final side view closes', async () => {
    const { user, space } = await renderTopBar();
    act(() => space().open(sideView('docs', 'Agentic docs')));
    await user.click(screen.getByRole('button', { name: 'Side views' }));
    await user.click(
      within(
        await screen.findByRole('dialog', { name: 'Side views' }),
      ).getByRole('button', { name: 'Close Agentic docs' }),
    );
    expect(space().sidePane).toBeUndefined();
    expect(screen.queryByRole('button', { name: 'Side views' })).toBeNull();
    expect(
      within(strip()).getByRole('tab', { name: 'Page 1', selected: true }),
    ).toBeTruthy();
  });
});
