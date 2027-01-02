import '@/styles/index.css';
import '../../../../_setup/clientHost';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { NewChatRow } from '@/features/editor/templates/primary/projects-sidebar/NewChatRow';
import { ProjectsSidebar } from '@/features/editor/templates/primary/projects-sidebar/ProjectsSidebar';
import { useProjectsSidebarPanel } from '@/features/editor/templates/primary/projects-sidebar/useProjectsSidebarPanel';
import { SIDEBAR_FOLDED_WIDTH } from '@/shared/app-shell/sidebar/useSidebarPanel';
import { WORK_SURFACE_GUTTER } from '@/shared/app-shell';
import { applyUtilities } from '../../../../_setup/applyBrowserUtilities';
import { renderWithProductData } from '../../../../_test-utils';
import { createFakeAgentSessionService } from '../../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from '../_workSpaceHarness';

// Account authentication is covered by ProductApp.
vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => null,
}));

function Sidebar() {
  return createElement(
    'div',
    { style: { display: 'flex', width: 600, height: 600 } },
    createElement(ProjectsSidebar, {
      sidebar: useProjectsSidebarPanel(),
      onHome: () => {},
      actions: createElement(NewChatRow),
    }),
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('folds to a narrow column of icons at the heights they had', async () => {
  await page.viewport(900, 700);
  const { user } = await renderWithProductData(
    // eslint-disable-next-line react/no-children-prop -- the harness takes the sidebar as children.
    createElement(WorkSpaceHarness, { children: createElement(Sidebar) }),
    { agentService: createFakeAgentSessionService().service },
  );
  const ICONS = ['Go to dashboard', 'New chat', 'Search projects and chats'];
  const sidebar = screen.getByRole('navigation', { name: 'Projects' });
  const heights = () =>
    ICONS.map((name) => {
      const control =
        screen.queryByRole('searchbox', { name }) ??
        within(sidebar).getByRole('button', { name });
      return control
        .closest('button, label')!
        .querySelector('svg')!
        .getBoundingClientRect().y;
    });
  await applyUtilities();
  const open = heights();

  await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
  await applyUtilities();
  await waitFor(() =>
    expect(sidebar.getBoundingClientRect().width).toBe(SIDEBAR_FOLDED_WIDTH),
  );
  expect(heights()).toEqual(open);

  // Every icon stands in the middle between the window's edge and the container's.
  const middle = (SIDEBAR_FOLDED_WIDTH + WORK_SURFACE_GUTTER) / 2;
  const buttons = [...sidebar.querySelectorAll('button')];
  // With What's new, Feedback and what unfolds it at the foot.
  expect(buttons).toHaveLength(ICONS.length + 3);
  for (const button of buttons) {
    const row = button.getBoundingClientRect();
    const mark = button.querySelector('svg')!.getBoundingClientRect();
    expect(row.x + row.width / 2).toBe(middle);
    expect(mark.x + mark.width / 2).toBe(middle);
  }
});
