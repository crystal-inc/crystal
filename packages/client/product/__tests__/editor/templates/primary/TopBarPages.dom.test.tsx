import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useOpenPageTabsStore } from '@/features/editor/core/stores/openPageTabs';

const workSurfaceBridge = vi.hoisted(() => ({
  canvasColor: '#f7f7f7',
  connected: true,
  candidateRef: vi.fn(),
}));

vi.mock(
  '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge',
  () => ({
    usePageTabWorkSurfaceCandidate: (candidate: boolean) => ({
      candidateRef: candidate ? workSurfaceBridge.candidateRef : undefined,
      connected: candidate && workSurfaceBridge.connected,
      canvasColor: workSurfaceBridge.canvasColor,
    }),
  }),
);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  usePageGroupCollapseStore.setState({ workspaceId: null, collapsed: {} });
  useActivePageStore.setState({ activePageId: null });
  useOpenPageTabsStore.setState({ workspaceId: null, open: null });
  workSurfaceBridge.canvasColor = '#f7f7f7';
  workSurfaceBridge.connected = true;
  workSurfaceBridge.candidateRef.mockClear();
});

describe('page tab visual states', () => {
  it('adds the next numbered page, activates it and opens inline rename', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const { user } = await renderWithDoc(<TopBarPages />);

    await user.click(screen.getByRole('button', { name: 'Add page' }));

    const addedTab = await screen.findByRole('tab', { name: 'Page 2' });
    addedTab.getBoundingClientRect = () =>
      DOMRect.fromRect({ width: 81, height: 28 });
    await act(async () => {
      for (const frame of frames.splice(0)) frame(performance.now());
    });

    expect(addedTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Page name' })).toBeTruthy();
  });

  it('connects the active page to the work surface, and only the active one', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        doc.addPage('Page 2');
      },
    });

    await user.click(screen.getByRole('tab', { name: 'Page 1' }));

    // Connecting is a DECISION — this tab is the one whose surface sits under
    // it — and the tab publishes that decision rather than leaving it to be
    // read back out of a class name. What connecting then LOOKS like is the
    // stylesheet's business and changes without this test.
    const active = screen.getByRole('tab', { name: 'Page 1' });
    const inactive = screen.getByRole('tab', { name: 'Page 2' });
    const strip = screen.getByRole('tablist', { name: 'Pages' });
    const activeWrapper = active.parentElement;
    expect(active.dataset.connected).toBe('true');
    expect(inactive.dataset.connected).toBe('false');
    expect(strip.classList.contains('items-center')).toBe(true);
    expect(strip.classList.contains('pt-[6px]')).toBe(true);
    expect(strip.classList.contains('pb-[7px]')).toBe(true);
    expect(active.classList.contains('h-[37px]')).toBe(true);
    expect(inactive.classList.contains('h-[30px]')).toBe(true);
    expect(active.classList.contains('self-start')).toBe(true);
    expect(active.classList.contains('pb-[7px]')).toBe(true);
    expect(active.classList.contains('pb-px')).toBe(false);
    expect(
      activeWrapper?.style.getPropertyValue('--page-tab-connected-bg'),
    ).toBe('#f7f7f7');
    expect(activeWrapper?.querySelector('[data-page-tab-shoulder]')).toBeNull();
    expect(
      activeWrapper?.querySelector('[data-native-toolbar-glass="tabBlur"]'),
    ).toBeNull();
    expect(
      inactive.parentElement?.querySelector('[data-page-tab-shoulder]'),
    ).toBeNull();
    expect(
      inactive.parentElement?.querySelector(
        '[data-native-toolbar-glass="tabBlur"]',
      ),
    ).toBeNull();
  });

  it('falls back to a free-standing tab when there is no surface to connect to', async () => {
    workSurfaceBridge.connected = false;
    const { user } = await renderWithDoc(<TopBarPages />);

    await user.click(screen.getByRole('tab', { name: 'Page 1' }));
    const active = screen.getByRole('tab', { name: 'Page 1' });

    // Still the active tab; just not merged into anything.
    expect(active.getAttribute('aria-selected')).toBe('true');
    expect(active.dataset.connected).toBe('false');
    // The shoulders are what join a tab to the surface, so with nothing to join
    // they must not be drawn at all.
    expect(
      active.parentElement?.querySelector('[data-page-tab-shoulder]'),
    ).toBeNull();
    expect(
      active.parentElement?.querySelector(
        '[data-native-toolbar-glass="tabBlur"]',
      ),
    ).toBeNull();
  });

  it('keeps an active grouped page as a capsule', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        const grouped = doc.addPage('Grouped');
        doc.addPageGroup('Design', 'blue', [grouped]);
      },
    });

    const grouped = screen.getByRole('tab', { name: 'Grouped' });
    await user.click(grouped);

    // Active, but never connected: a page inside a group sits in the group's
    // track, not against the work surface.
    expect(grouped.getAttribute('aria-selected')).toBe('true');
    expect(grouped.dataset.connected).toBe('false');
    expect(
      grouped.parentElement?.querySelector('[data-page-tab-shoulder]'),
    ).toBeNull();
  });

  it('renders a labelled group containing its member tabs', async () => {
    await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        const home = doc.addPage('Home');
        const about = doc.addPage('About');
        doc.addPageGroup('Design', 'blue', [home, about]);
      },
    });

    const groupLabel = screen.getByRole('button', { name: 'Collapse Design' });

    expect(groupLabel.getAttribute('aria-expanded')).toBe('true');
    // The label is read out — it is the group's name, not decoration beside it.
    expect(groupLabel.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Home' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'About' })).toBeTruthy();

    expect(screen.getByRole('button', { name: 'Add page' })).toBeTruthy();

    const strip = screen.getByRole('tablist', { name: 'Pages' });
    const stripClasses = Array.from(
      strip.querySelectorAll<HTMLElement>('[class]'),
    )
      .map((element) => element.className)
      .join(' ');
    expect(stripClasses).not.toContain('primary');
    expect(
      screen
        .getByRole('button', { name: 'Add page' })
        .classList.contains('focus-visible:ring-[var(--page-strip-feedback)]'),
    ).toBe(true);
  });

  it('collapses to one chip and expands from it', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        doc.addPageGroup('Design', 'blue', [doc.addPage('Home')]);
      },
    });

    await user.click(screen.getByRole('button', { name: 'Collapse Design' }));

    const chip = await screen.findByRole('button', { name: 'Design' });
    expect(screen.queryByRole('tab', { name: 'Home' })).toBeNull();
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(chip.getAttribute('aria-controls')).toBeNull();

    await user.click(chip);

    expect(await screen.findByRole('tab', { name: 'Home' })).toBeTruthy();
  });

  it('shows the active member in a collapsed chip', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        doc.addPageGroup('Design', 'blue', [doc.addPage('Home')]);
      },
    });

    await user.click(screen.getByRole('tab', { name: 'Home' }));
    await user.click(screen.getByRole('button', { name: 'Collapse Design' }));

    const chip = await screen.findByRole('button', { name: 'Design · Home' });

    // The chip stands in for the whole collapsed group, so it has to say which
    // member is showing — the name IS the information.
    expect(chip).toBeTruthy();
  });

  it('starts inline rename from a double-click on the expanded header', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        doc.addPageGroup('Design', 'blue', [doc.addPage('Home')]);
      },
    });

    await user.dblClick(
      screen.getByRole('button', { name: 'Collapse Design' }),
    );

    expect(
      await screen.findByRole('textbox', { name: 'Group name' }),
    ).toBeTruthy();
  });
});

describe('page tab multi-select', () => {
  const threePages = (doc: import('@repo/workspace').WorkspaceDoc) => {
    doc.addPage('One');
    doc.addPage('Two');
    doc.addPage('Three');
  };

  it('cmd+click adds a tab without changing the active page', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: threePages,
    });

    await user.click(screen.getByRole('tab', { name: 'One' }));
    await user.keyboard('{Meta>}');
    await user.click(screen.getByRole('tab', { name: 'Three' }));
    await user.keyboard('{/Meta}');

    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('One');
    expect(
      screen.getByRole('tab', { name: 'Three' }).getAttribute('data-selected'),
    ).toBe('true');
  });

  it('shift+click selects a range in visible strip order', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: threePages,
    });

    await user.click(screen.getByRole('tab', { name: 'One' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('tab', { name: 'Three' }));
    await user.keyboard('{/Shift}');

    for (const name of ['One', 'Two', 'Three']) {
      expect(
        screen.getByRole('tab', { name }).getAttribute('data-selected'),
      ).toBe('true');
    }
  });

  it('does not include hidden members of a collapsed group in a shift range', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        const hiddenA = doc.addPage('Hidden A');
        const hiddenB = doc.addPage('Hidden B');
        doc.addPageGroup('Design', 'blue', [hiddenA, hiddenB]);
        doc.addPage('Last');
      },
    });

    await user.click(screen.getByRole('button', { name: 'Collapse Design' }));
    const chip = await screen.findByRole('button', { name: 'Design' });
    await user.click(screen.getByRole('tab', { name: 'Page 1' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('tab', { name: 'Last' }));
    await user.keyboard('{/Shift}');
    await user.click(chip);

    expect(
      (await screen.findByRole('tab', { name: 'Hidden A' })).getAttribute(
        'data-selected',
      ),
    ).toBe('false');
    expect(
      screen
        .getByRole('tab', { name: 'Hidden B' })
        .getAttribute('data-selected'),
    ).toBe('false');
  });

  it('a plain click clears the selection instead of marking the clicked tab', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: threePages,
    });

    await user.click(screen.getByRole('tab', { name: 'One' }));
    await user.keyboard('{Shift>}');
    await user.click(screen.getByRole('tab', { name: 'Three' }));
    await user.keyboard('{/Shift}');
    await user.click(screen.getByRole('tab', { name: 'Two' }));

    expect(
      screen.getByRole('tab', { name: 'One' }).getAttribute('data-selected'),
    ).toBe('false');
    // Active, not selected: nothing is left marked when the page changes later.
    expect(
      screen.getByRole('tab', { name: 'Two' }).getAttribute('data-selected'),
    ).toBe('false');
  });

  it('escape clears the selection', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: threePages,
    });

    await user.click(screen.getByRole('tab', { name: 'One' }));
    await user.keyboard('{Meta>}');
    await user.click(screen.getByRole('tab', { name: 'Two' }));
    await user.keyboard('{/Meta}');
    await user.keyboard('{Escape}');

    expect(
      screen.getByRole('tab', { name: 'Two' }).getAttribute('data-selected'),
    ).toBe('false');
  });
});

describe('page group context menus', () => {
  it('groups a selection in visible order even when tabs were selected in reverse', async () => {
    const { user, doc } = await renderWithDoc(<TopBarPages />, {
      setup: (workspace) => {
        workspace.addPage('One');
        workspace.addPage('Two');
      },
    });

    await user.click(screen.getByRole('tab', { name: 'Two' }));
    await user.keyboard('{Meta>}');
    await user.click(screen.getByRole('tab', { name: 'One' }));
    await user.keyboard('{/Meta}');
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('tab', { name: 'One' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Group 2 pages' }),
    );

    const group = doc
      .getPageStripEntries()
      .find((entry) => entry.kind === 'group');
    if (group?.kind !== 'group') throw new Error('expected group');
    expect(group.pages.map((page) => page.name)).toEqual(['One', 'Two']);
  });

  it('right-clicking an unselected tab acts on that tab alone and marks nothing', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        doc.addPage('One');
        doc.addPage('Two');
      },
    });

    await user.click(screen.getByRole('tab', { name: 'One' }));
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('tab', { name: 'Two' }),
    });

    expect(
      await screen.findByRole('menuitem', { name: 'Group 1 page' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('tab', { name: 'One' }).getAttribute('data-selected'),
    ).toBe('false');
    expect(
      screen.getByRole('tab', { name: 'Two' }).getAttribute('data-selected'),
    ).toBe('false');
  });

  it('ungroups from the group menu', async () => {
    const { user, doc } = await renderWithDoc(<TopBarPages />, {
      setup: (workspace) => {
        workspace.addPageGroup('Design', 'blue', [workspace.addPage('Home')]);
      },
    });

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'Collapse Design' }),
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Ungroup' }));

    expect(doc.getPageGroups()).toEqual([]);
    expect(await screen.findByRole('tab', { name: 'Home' })).toBeTruthy();
  });

  it('opens inline rename from the menu of a collapsed group', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        doc.addPageGroup('Design', 'blue', [doc.addPage('Home')]);
      },
    });

    await user.click(screen.getByRole('button', { name: 'Collapse Design' }));
    const chip = await screen.findByRole('button', { name: 'Design' });
    await user.pointer({ keys: '[MouseRight]', target: chip });
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

    expect(
      await screen.findByRole('textbox', { name: 'Group name' }),
    ).toBeTruthy();
  });

  it('disables closing a group that holds every open tab', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        doc.addPageGroup('Design', 'blue', [doc.getPages()[0]!.id]);
      },
    });

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'Collapse Design' }),
    });

    const item = await screen.findByRole('menuitem', { name: 'Close pages' });
    expect((item as HTMLButtonElement).disabled).toBe(true);
  });

  it('closes every tab of a group, keeping its pages and the group in the document', async () => {
    const { user, doc } = await renderWithDoc(<TopBarPages />, {
      setup: (workspace) => {
        const home = workspace.addPage('Home');
        const about = workspace.addPage('About');
        workspace.addPageGroup('Design', 'blue', [home, about]);
      },
    });

    await user.click(screen.getByRole('tab', { name: 'Home' }));
    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'Collapse Design' }),
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Close pages' }),
    );

    expect(await screen.findByRole('tab', { name: 'Page 1' })).toBeTruthy();
    expect(
      screen.getByRole('tab', { name: 'Page 1' }).getAttribute('aria-selected'),
    ).toBe('true');
    expect(screen.queryByRole('tab', { name: 'Home' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'About' })).toBeNull();
    expect(doc.getPages().map((page) => page.name)).toEqual([
      'Page 1',
      'Home',
      'About',
    ]);
    expect(doc.getPageGroups()).toHaveLength(1);
  });
});
