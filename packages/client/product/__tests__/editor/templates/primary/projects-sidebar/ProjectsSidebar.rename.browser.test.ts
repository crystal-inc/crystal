import '@/styles/index.css';
import '../../../../_setup/clientHost';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { ProjectsSidebar } from '@/features/editor/templates/primary/projects-sidebar/ProjectsSidebar';
import { useProjectsSidebarPanel } from '@/features/editor/templates/primary/projects-sidebar/useProjectsSidebarPanel';
import { applyUtilities } from '../../../../_setup/applyBrowserUtilities';
import { renderWithProductData } from '../../../../_test-utils';
import { createFakeAgentSessionService } from '../../../../features/agent/_fakeAgentSessionService';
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
// Both need a catalog, which the open file's row does not.
vi.mock(
  '@/features/editor/templates/primary/projects-sidebar/OtherFiles',
  () => ({ OtherFiles: () => null }),
);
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
      createElement('p', null, 'What belongs to the file'),
    ),
  );
}

const nameButton = () => screen.queryByRole('button', { name: 'Orbit' });
const nameField = () =>
  screen.queryByRole<HTMLInputElement>('textbox', { name: 'File name' });

/** Where the open file's row has its icon, its name and what is under it, and the name's weight. */
function picture() {
  const field = nameField();
  const name = field ?? nameButton()!.querySelector<HTMLElement>('span')!;
  const icon = [...name.closest('.group\\/row')!.querySelectorAll('svg')].find(
    (svg) => svg.getBoundingClientRect().width > 0,
  )!;
  const style = getComputedStyle(name);
  const below = screen.queryByText('What belongs to the file');
  return JSON.stringify({
    icon: [icon.getBoundingClientRect().x, icon.getBoundingClientRect().y],
    shape: icon.innerHTML,
    name: name.getBoundingClientRect().x + parseFloat(style.paddingLeft),
    font: [style.fontWeight, style.fontSize],
    below: below?.getBoundingClientRect().y,
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it('edits the name where it stands: nothing around it moves in any frame', async () => {
  await page.viewport(900, 700);
  await renderWithProductData(
    // eslint-disable-next-line react/no-children-prop -- the harness takes the sidebar as children.
    createElement(WorkSpaceHarness, { children: createElement(Sidebar) }),
    { agentService: createFakeAgentSessionService().service },
  );
  // Once through, so the styles of both states are there before the frames are read.
  await applyUtilities();
  await userEvent.dblClick(nameButton()!);
  await waitFor(() => expect(document.activeElement).toBe(nameField()));
  await applyUtilities();
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(nameButton()).toBeTruthy());

  await userEvent.hover(nameButton()!);
  const before = picture();
  const frames: string[] = [];
  let watching = true;
  const watch = () => {
    if (!watching) return;
    frames.push(picture());
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
  // Each press held as a hand holds it, so frames pass between the two clicks.
  await userEvent.dblClick(nameButton()!, { delay: 60 });
  await waitFor(() => expect(document.activeElement).toBe(nameField()));
  // Past the time a click waits for a second one.
  await new Promise((resolve) => setTimeout(resolve, 300));
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(nameButton()).toBeTruthy());
  watching = false;

  expect(frames.length).toBeGreaterThan(10);
  expect([...new Set(frames)]).toEqual([before]);
});
