import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { usePageGroupCollapseStore } from '@/features/editor/core/stores/pageGroupCollapse';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { PageGroupCapsule } from '@/features/editor/templates/primary/page-tabs/PageGroupCapsule';
import { PageGroupChip } from '@/features/editor/templates/primary/page-tabs/PageGroupChip';

afterEach(() => {
  cleanup();
  usePageGroupCollapseStore.setState({ workspaceId: null, collapsed: {} });
  useActivePageStore.setState({ activePageId: null });
});

describe('page groups in the top bar', () => {
  it('renders a labelled group containing its member tabs', async () => {
    await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        const home = doc.addPage('Home');
        const about = doc.addPage('About');
        doc.addPageGroup('Design', 'blue', [home, about]);
      },
    });

    const group = screen.getByRole('group', { name: 'Design' });
    const groupLabel = screen.getByRole('button', { name: 'Collapse Design' });

    expect(group.classList.contains('h-[32px]')).toBe(true);
    expect(group.classList.contains('rounded-[12px]')).toBe(true);
    expect(group.classList.contains('p-0.5')).toBe(true);
    expect(group.classList.contains('bg-[var(--page-group-bg)]')).toBe(true);
    expect(group.style.backgroundColor).toBe('');
    expect(groupLabel.getAttribute('aria-expanded')).toBe('true');
    expect(groupLabel.classList.contains('h-[28px]')).toBe(true);
    expect(groupLabel.classList.contains('px-2.5')).toBe(true);
    expect(groupLabel.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Home' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'About' })).toBeTruthy();

    const addPage = screen.getByRole('button', { name: 'Add page' });
    const addPageIcon = addPage.querySelector('svg');

    expect(addPage.classList.contains('size-7')).toBe(true);
    expect(addPage.classList.contains('rounded-[9px]')).toBe(true);
    expect(addPageIcon?.getAttribute('width')).toBe('14');
    expect(addPageIcon?.getAttribute('height')).toBe('14');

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

    expect(chip.classList.contains('h-[32px]')).toBe(true);
    expect(chip.classList.contains('rounded-[12px]')).toBe(true);
    expect(chip.classList.contains('py-0.5')).toBe(true);
    expect(chip.classList.contains('active:scale-95')).toBe(false);
    expect(chip.classList.contains('bg-[var(--app-toolbar-active-bg)]')).toBe(
      false,
    );
    expect(chip.classList.contains('bg-[var(--page-group-bg)]')).toBe(true);
    expect(chip.style.backgroundColor).toBe('');
    expect(
      chip.closest('[role="tablist"]')?.classList.contains('gap-1.5'),
    ).toBe(true);
  });

  it('keeps drag and focus feedback on flat group tracks', () => {
    const noop = () => undefined;

    render(
      <>
        <PageGroupCapsule
          groupId='expanded'
          name='Expanded'
          editing={false}
          dropActive
          insertBefore
          onCollapse={noop}
          onStartRename={noop}
          onRename={noop}
          onEditComplete={noop}
        >
          <span />
        </PageGroupCapsule>
        <PageGroupChip
          groupId='collapsed'
          name='Collapsed'
          activePageName={null}
          dropActive
          insertAfter
          onExpand={noop}
          onStartRename={noop}
        />
      </>,
    );

    const expanded = screen.getByRole('group', { name: 'Expanded' });
    const collapsed = screen.getByRole('button', { name: 'Collapsed' });

    for (const surface of [expanded, collapsed]) {
      expect(
        Array.from(surface.classList).some((name) =>
          name.startsWith('shadow-'),
        ),
      ).toBe(false);
      expect(surface.style.boxShadow).toBe('');
      expect(surface.classList.contains('ring-2')).toBe(true);
      expect(
        surface.classList.contains('ring-[var(--page-strip-feedback)]'),
      ).toBe(true);
    }
    expect(collapsed.classList.contains('focus-visible:ring-2')).toBe(true);
    expect(
      collapsed.classList.contains(
        'focus-visible:ring-[var(--page-strip-feedback)]',
      ),
    ).toBe(true);
    expect(
      screen
        .getByRole('button', { name: 'Collapse Expanded' })
        .classList.contains('focus-visible:ring-[var(--page-strip-feedback)]'),
    ).toBe(true);

    for (const surface of [expanded, collapsed]) {
      const indicators = surface.querySelectorAll('[aria-hidden="true"]');
      expect(indicators).toHaveLength(1);
      expect(
        indicators[0]?.classList.contains('bg-[var(--page-strip-feedback)]'),
      ).toBe(true);
    }
    expect(
      collapsed.querySelector('.size-1\\.5'),
      'collapsed groups do not render a stored-color dot',
    ).toBeNull();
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

  it('a plain click narrows the selection to one tab', async () => {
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
    expect(
      screen.getByRole('tab', { name: 'Two' }).getAttribute('data-selected'),
    ).toBe('true');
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

  it('right-clicking an unselected tab narrows the selection before opening the menu', async () => {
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
    ).toBe('true');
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

  it('disables deleting a group that holds every page', async () => {
    const { user } = await renderWithDoc(<TopBarPages />, {
      setup: (doc) => {
        doc.addPageGroup('Design', 'blue', [doc.getPages()[0]!.id]);
      },
    });

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('button', { name: 'Collapse Design' }),
    });

    const item = await screen.findByRole('menuitem', { name: 'Delete pages' });
    expect((item as HTMLButtonElement).disabled).toBe(true);
  });

  it('deletes all group members as one menu action and removes the empty group', async () => {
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
      await screen.findByRole('menuitem', { name: 'Delete pages' }),
    );

    expect(await screen.findByRole('tab', { name: 'Page 1' })).toBeTruthy();
    expect(
      screen.getByRole('tab', { name: 'Page 1' }).getAttribute('aria-selected'),
    ).toBe('true');
    expect(screen.queryByRole('tab', { name: 'Home' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'About' })).toBeNull();
    expect(doc.getPageGroups()).toEqual([]);
  });
});
