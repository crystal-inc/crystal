import '@/styles/index.css';
import '../../../../_setup/clientHost';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { OpenFileChats } from '@/features/editor/templates/primary/projects-sidebar/OpenFileChats';
import { ProjectsSidebar } from '@/features/editor/templates/primary/projects-sidebar/ProjectsSidebar';
import { useProjectsSidebarPanel } from '@/features/editor/templates/primary/projects-sidebar/useProjectsSidebarPanel';
import { applyUtilities } from '../../../../_setup/applyBrowserUtilities';
import { renderWithProductData } from '../../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from '../_workSpaceHarness';

vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => null,
}));
vi.mock('@/features/editor/core/hooks/useWorkspace', () => ({
  useWorkspaceNameAvailability: () => 'ready',
  useWorkspaceName: () => ({
    name: 'Orbit',
    pending: false,
    rename: () => {},
    project: null,
  }),
}));
vi.mock('@/features/workspace-catalog', () => ({
  useCatalogNavigation: () => ({ navigate: () => {} }),
  useRenameWorkspaceInPlace: () => () => {},
  useOptionalWorkspaceCatalog: () => null,
}));
vi.mock('@/features/workspace-dashboard/shared/useAllRecentWorkspaces', () => ({
  useAllRecentWorkspaces: () => ({ data: [{ id: 'other', name: 'Comet' }] }),
}));
// Needs a catalog, which the rows do not.
vi.mock(
  '@/features/editor/templates/primary/projects-sidebar/NewFileButton',
  () => ({ NewFileButton: () => null }),
);

function Sidebar() {
  return createElement(
    'div',
    { style: { display: 'flex', width: 600, height: 600 } },
    createElement(
      ProjectsSidebar,
      {
        workspaceId: 'open-file',
        sidebar: useProjectsSidebarPanel(),
        onHome: () => {},
      },
      createElement(OpenFileChats),
    ),
  );
}

const nameButton = (name: string) => screen.queryByRole('button', { name });
const nameField = () =>
  screen.queryByRole<HTMLInputElement>('textbox', {
    name: /^(File|Chat) name$/,
  });

/** Where the row called `name` has its icon and its name, the name's weight, and where the last row is. */
function picture(name: string) {
  const text =
    nameField() ?? nameButton(name)!.querySelector<HTMLElement>('span')!;
  const icon = [...text.closest('.group\\/row')!.querySelectorAll('svg')].find(
    (svg) => svg.getBoundingClientRect().width > 0,
  )!;
  const style = getComputedStyle(text);
  return JSON.stringify({
    icon: [icon.getBoundingClientRect().x, icon.getBoundingClientRect().y],
    shape: icon.innerHTML,
    color: getComputedStyle(icon).color,
    name: text.getBoundingClientRect().x + parseFloat(style.paddingLeft),
    font: [style.fontWeight, style.fontSize],
    rows: [...document.querySelectorAll('.group\\/row')].map(
      (row) => row.getBoundingClientRect().y,
    ),
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it.each([
  ['the open file', 'Orbit'],
  ['another file', 'Comet'],
  ['a chat', 'Pricing'],
])(
  'edits the name of %s where it stands: nothing moves in any frame',
  async (_, name) => {
    await page.viewport(900, 700);
    const fake = createFakeAgentSessionService();
    await renderWithProductData(
      // eslint-disable-next-line react/no-children-prop -- the harness takes the sidebar as children.
      createElement(WorkSpaceHarness, { children: createElement(Sidebar) }),
      {
        agentService: fake.service,
        setup: (doc) =>
          fake.setSessions([
            {
              sessionId: 's1',
              documentId: doc.id,
              model: {
                id: SCRIPTED_MODEL.id,
                executionLocation: SCRIPTED_MODEL.executionLocation,
              },
              title: 'Pricing',
              lastTurn: null,
              createdAt: new Date(0).toISOString(),
            },
          ]),
      },
    );
    await screen.findByRole('button', { name: 'Pricing' });
    // Once through, so the styles of both states are there before the frames are read.
    await applyUtilities();
    await userEvent.dblClick(nameButton(name)!);
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    await applyUtilities();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(nameButton(name)).toBeTruthy());

    await userEvent.hover(nameButton(name)!);
    // The icon of another file comes up to its name as the row is pointed at.
    await Promise.all(document.getAnimations().map((each) => each.finished));
    const before = picture(name);
    const frames: string[] = [];
    let watching = true;
    const watch = () => {
      if (!watching) return;
      frames.push(picture(name));
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
    // Each press held as a hand holds it, so frames pass between the two clicks.
    await userEvent.dblClick(nameButton(name)!, { delay: 60 });
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
    // Past the time a click waits for a second one.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(nameButton(name)).toBeTruthy());
    watching = false;

    expect(frames.length).toBeGreaterThan(10);
    expect([...new Set(frames)]).toEqual([before]);
  },
);
