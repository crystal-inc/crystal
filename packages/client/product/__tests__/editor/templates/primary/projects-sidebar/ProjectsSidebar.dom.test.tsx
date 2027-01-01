import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takePendingEditorPrompt } from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import { NewChatRow } from '@/features/editor/templates/primary/projects-sidebar/NewChatRow';
import { OpenFileChats } from '@/features/editor/templates/primary/projects-sidebar/OpenFileChats';
import { ProjectsSidebar } from '@/features/editor/templates/primary/projects-sidebar/ProjectsSidebar';
import { useProjectsSidebarPanel } from '@/features/editor/templates/primary/projects-sidebar/useProjectsSidebarPanel';
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from '@/shared/app-shell/sidebar/useSidebarPanel';
import { save } from '../../../../_setup/clientHost';
import { renderWithProductData } from '../../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness, WorkSpaceProbe } from '../_workSpaceHarness';

const goHome = vi.fn();
const catalog = vi.hoisted(() => ({
  availability: 'ready' as 'ready' | 'unavailable',
  navigate: vi.fn(),
  rename: vi.fn(),
  renameOther: vi.fn(),
}));

vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => <button type='button'>Account</button>,
}));
vi.mock('@/features/editor/core/hooks/useWorkspace', () => ({
  useWorkspaceNameAvailability: () => catalog.availability,
  useWorkspaceName: () => ({
    name: 'Orbit',
    pending: false,
    rename: catalog.rename,
  }),
}));
vi.mock('@/features/workspace-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/workspace-catalog')>()),
  useCatalogNavigation: () => ({ navigate: catalog.navigate }),
  useRenameWorkspaceInPlace: () => catalog.renameOther,
}));
vi.mock('@/features/workspace-dashboard/shared/useAllRecentWorkspaces', () => ({
  useAllRecentWorkspaces: () => ({
    data: [
      { id: 'open-file', name: 'Orbit' },
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `file-${index}`,
        name: `File ${index}`,
      })),
    ],
  }),
}));

function Sidebar() {
  return (
    <ProjectsSidebar
      workspaceId='open-file'
      sidebar={useProjectsSidebarPanel()}
      onHome={goHome}
      actions={<NewChatRow />}
    >
      <OpenFileChats />
    </ProjectsSidebar>
  );
}

async function renderSidebar() {
  const fake = createFakeAgentSessionService();
  const result = await renderWithProductData(
    <WorkSpaceHarness>
      <Sidebar />
      <WorkSpaceProbe />
    </WorkSpaceHarness>,
    {
      agentService: fake.service,
      setup(doc) {
        fake.setSessions(
          Array.from({ length: 8 }, (_, index) => ({
            sessionId: `chat-${index}`,
            documentId: doc.id,
            model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
            title: `Chat ${index}`,
            lastTurn:
              index === 1 ? { turnId: 't1', status: 'running' as const } : null,
            createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          })),
        );
      },
    },
  );
  await screen.findByRole('button', { name: 'Chat 0' });
  return { ...result, fake };
}

const button = (name: string) => screen.queryByRole('button', { name });
const view = () => screen.getByLabelText('Workspace view').textContent;

beforeEach(() => {
  catalog.availability = 'ready';
  catalog.navigate.mockClear();
  catalog.rename.mockClear();
  catalog.renameOther.mockClear();
  save.mockClear();
  goHome.mockClear();
  useEditorChromeStore.getState().update({ sidebarOpen: true });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('ProjectsSidebar', () => {
  it('leads with the open file, what belongs to it, and the other files after', async () => {
    const { user } = await renderSidebar();
    // The open file is not listed again among the others.
    expect(screen.getAllByRole('button', { name: 'Orbit' })).toHaveLength(1);
    expect(button('File 7')).toBeTruthy();
    expect(button('File 8')).toBeNull();

    await user.click(button('File 3')!);
    await waitFor(() =>
      expect(catalog.navigate).toHaveBeenCalledExactlyOnceWith({
        screen: 'editor',
        workspaceId: 'file-3',
      }),
    );

    const file = button('Orbit')!;
    expect(file.getAttribute('aria-expanded')).toBe('true');
    await user.click(file);
    await waitFor(() => expect(button('Chat 0')).toBeNull());
    expect(button('File 3')).toBeTruthy();
  });

  it('folds to its icons, which still work, and opens again from the same place', async () => {
    const { user } = await renderSidebar();
    await user.click(button('Go to dashboard')!);
    expect(goHome).toHaveBeenCalledOnce();

    const fold = button('Collapse sidebar')!;
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    await user.click(fold);
    // The same button, still under the pointer.
    expect(button('Expand sidebar')).toBe(fold);
    await waitFor(() => expect(button('Chat 0')).toBeNull());
    expect(button('Orbit')).toBeNull();
    expect(button('File 0')).toBeNull();
    expect(
      screen.queryByRole('separator', { name: 'Resize projects' }),
    ).toBeNull();
    expect(button('Account')).toBeTruthy();
    await user.click(button('Go to dashboard')!);
    expect(goHome).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect((button('New chat') as HTMLButtonElement).disabled).toBe(false),
    );
    await user.click(button('New chat')!);
    expect(view()).toBe('new-chat');
    expect(button('Chat 0')).toBeNull();

    // Search needs the field: it opens with the caret in it.
    await user.click(button('Search projects and chats')!);
    expect(document.activeElement).toBe(
      screen.getByRole('searchbox', { name: 'Search projects and chats' }),
    );

    await user.click(fold);
    await user.click(fold);
    expect(button('Chat 0')).toBeTruthy();
    expect(fold.getAttribute('aria-expanded')).toBe('true');
  });

  it('takes the width the reader drags it to, and keeps it', async () => {
    const first = await renderSidebar();
    const handle = () =>
      screen.getByRole('separator', { name: 'Resize projects' });
    const width = () => Number(handle().getAttribute('aria-valuenow'));
    expect(width()).toBe(SIDEBAR_DEFAULT_WIDTH);

    fireEvent.pointerDown(handle(), { clientX: 228, pointerId: 1 });
    fireEvent.pointerMove(handle(), { clientX: 288, pointerId: 1 });
    fireEvent.pointerUp(handle(), { clientX: 288, pointerId: 1 });
    expect(width()).toBe(SIDEBAR_DEFAULT_WIDTH + 60);

    first.unmount();
    await renderSidebar();
    expect(width()).toBe(SIDEBAR_DEFAULT_WIDTH + 60);
    handle().focus();
    fireEvent.keyDown(handle(), { key: 'Home' });
    expect(width()).toBe(SIDEBAR_MIN_WIDTH);
    fireEvent.keyDown(handle(), { key: 'End' });
    expect(width()).toBe(SIDEBAR_MAX_WIDTH);
  });

  it('renames the open file from its options, in its row', async () => {
    const { user } = await renderSidebar();
    await user.click(button('File options')!);
    expect(screen.getByRole('menuitem', { name: 'Pages…' })).toBeTruthy();
    expect(
      screen.getByRole('menuitem', { name: 'Export .crystal' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('menuitem', { name: 'Rename file' }));
    const field = screen.getByRole('textbox', { name: 'File name' });
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard('Comet{Enter}');
    expect(catalog.rename).toHaveBeenCalledExactlyOnceWith('Comet');
    expect(button('Orbit')).toBeTruthy();
  });

  it('renames the open file from a double-click on its name, with its chats left in sight', async () => {
    const { user } = await renderSidebar();
    const folded = vi.fn();
    const watch = new MutationObserver(() => {
      if (!button('Chat 0')) folded();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    await user.dblClick(button('Orbit')!);
    const field = screen.getByRole('textbox', { name: 'File name' });
    await waitFor(() => expect(document.activeElement).toBe(field));
    // Past the time a click waits for a second one.
    await new Promise((resolve) => setTimeout(resolve, 300));
    watch.disconnect();
    expect(folded).not.toHaveBeenCalled();
    await user.keyboard('Comet{Enter}');
    expect(catalog.rename).toHaveBeenCalledExactlyOnceWith('Comet');
    expect(button('Orbit')?.getAttribute('aria-expanded')).toBe('true');
  });

  it('folds the open file’s chats from one click on its name, and from the keyboard', async () => {
    const { user } = await renderSidebar();
    await user.click(button('Orbit')!);
    await waitFor(() => expect(button('Chat 0')).toBeNull());
    expect(screen.queryByRole('textbox', { name: 'File name' })).toBeNull();
    button('Orbit')!.focus();
    await user.keyboard('{Enter}');
    expect(button('Chat 0')).toBeTruthy();
  });

  it('renames another file from a double-click on its name, without opening it', async () => {
    const { user } = await renderSidebar();
    await user.dblClick(button('File 3')!);
    const field = screen.getByRole<HTMLInputElement>('textbox', {
      name: 'File name',
    });
    expect(field.value).toBe('File 3');
    await waitFor(() => expect(document.activeElement).toBe(field));
    // Past the time a click waits for a second one.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await user.keyboard('Comet{Enter}');
    expect(catalog.renameOther).toHaveBeenCalledExactlyOnceWith(
      'file-3',
      'Comet',
    );
    expect(button('File 3')).toBeTruthy();
    expect(catalog.navigate).not.toHaveBeenCalled();
  });

  it('renames a chat from a double-click on its name, and finds it by the new one', async () => {
    const { user } = await renderSidebar();
    await user.dblClick(button('Chat 2')!);
    const field = screen.getByRole<HTMLInputElement>('textbox', {
      name: 'Chat name',
    });
    expect(field.value).toBe('Chat 2');
    expect(view()).toBe('chat:chat-2');
    await waitFor(() => expect(document.activeElement).toBe(field));
    await user.keyboard('Pricing page{Enter}');
    expect(button('Chat 2')).toBeNull();
    expect(button('Pricing page')!.getAttribute('aria-current')).toBe('page');
    await user.type(
      screen.getByRole('searchbox', { name: 'Search projects and chats' }),
      'pricing',
    );
    expect(button('Pricing page')).toBeTruthy();
    expect(button('Chat 0')).toBeNull();
  });

  it('leaves an unsent chat without a name to edit', async () => {
    const { user } = await renderSidebar();
    await waitFor(() =>
      expect((button('New chat') as HTMLButtonElement).disabled).toBe(false),
    );
    await user.click(button('New chat')!);
    await user.dblClick(button('Untitled')!);
    expect(screen.queryByRole('textbox', { name: 'Chat name' })).toBeNull();
  });

  it('exports the open file under its name', async () => {
    const { user } = await renderSidebar();
    await user.click(button('File options')!);
    await user.click(screen.getByRole('menuitem', { name: 'Export .crystal' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith(
        expect.any(Uint8Array),
        'Orbit.crystal',
        'application/zip',
      ),
    );
  });

  it('opens chats, marks the open one and those at work, and pages the rest', async () => {
    const { user } = await renderSidebar();
    expect(
      button('Chat 1Working')!.querySelector('[data-ai-flow-task-loading]'),
    ).toBeTruthy();
    const chats = within(screen.getByRole('group', { name: 'Chats' }));
    expect(button('Chat 6')).toBeNull();
    await user.click(chats.getByRole('button', { name: 'Show more' }));
    await user.click(button('Chat 6')!);
    expect(view()).toBe('chat:chat-6');
    expect(button('Chat 6')!.getAttribute('aria-current')).toBe('page');
  });

  it('marks one place: the open chat, or the open file with no chat in sight', async () => {
    const { user } = await renderSidebar();
    const current = () =>
      screen
        .getAllByRole('button')
        .filter((row) => row.getAttribute('aria-current') === 'page')
        .map((row) => row.textContent);
    expect(current()).toEqual(['Orbit']);
    await user.click(button('Chat 0')!);
    expect(current()).toEqual(['Chat 0']);
    // Folded away, the chat leaves the mark to its file.
    await user.click(button('Orbit')!);
    await waitFor(() => expect(current()).toEqual(['Orbit']));
  });

  it('lists one unsent chat, and only while it is shown', async () => {
    const { user } = await renderSidebar();
    await waitFor(() =>
      expect((button('New chat') as HTMLButtonElement).disabled).toBe(false),
    );
    await user.click(button('New chat')!);
    await user.click(button('New chat')!);
    const draft = screen.getAllByRole('button', { name: 'Untitled' });
    expect(draft).toHaveLength(1);
    expect(draft[0]!.getAttribute('aria-current')).toBe('page');
    await user.click(button('Chat 0')!);
    expect(button('Untitled')).toBeNull();
    await user.click(button('New chat')!);
    expect(screen.getAllByRole('button', { name: 'Untitled' })).toHaveLength(1);
    expect(view()).toBe('new-chat');
  });

  it('keeps a chat’s options apart from opening it', async () => {
    const { user } = await renderSidebar();
    const row = within(screen.getByRole('group', { name: 'Chat 2' }));
    await user.click(row.getByRole('button', { name: 'Chat options' }));
    expect(screen.getByRole('menuitem', { name: 'Copy title' })).toBeTruthy();
    expect(view()).toBe('new-chat');
    await user.click(screen.getByRole('menuitem', { name: 'Open chat' }));
    expect(view()).toBe('chat:chat-2');
  });

  it('starts a chat from the plus beside a project, in that project', async () => {
    const { user } = await renderSidebar();
    const here = button('New chat in Orbit') as HTMLButtonElement;
    await waitFor(() => expect(here.disabled).toBe(false));
    await user.click(button('Chat 0')!);
    // Its chats come back into sight with the new one.
    await user.click(button('Orbit')!);
    await user.click(here);
    expect(view()).toBe('new-chat');
    expect(button('Untitled')!.getAttribute('aria-current')).toBe('page');
    expect(catalog.navigate).not.toHaveBeenCalled();

    // Another project opens first, and its editor starts the chat.
    await user.click(button('New chat in File 3')!);
    expect(catalog.navigate).toHaveBeenCalledExactlyOnceWith({
      screen: 'editor',
      workspaceId: 'file-3',
    });
    expect(takePendingEditorPrompt('file-3')).toEqual({ text: '' });
  });

  it('searches every chat and file, and Escape ends the search', async () => {
    const { user } = await renderSidebar();
    const search = screen.getByRole<HTMLInputElement>('searchbox', {
      name: 'Search projects and chats',
    });
    await user.type(search, 'chat 7');
    expect(button('Chat 7')).toBeTruthy();
    expect(button('Chat 0')).toBeNull();
    expect(button('File 0')).toBeNull();
    await user.clear(search);
    await user.type(search, 'file 9');
    expect(button('File 9')).toBeTruthy();
    expect(screen.getByText('No matching chats')).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(search.value).toBe('');
    expect(document.activeElement).not.toBe(search);
    expect(button('Chat 0')).toBeTruthy();
    expect(button('File 0')).toBeTruthy();
  });

  it('keeps what belongs to the open file without a catalog to name it', async () => {
    catalog.availability = 'unavailable';
    await renderSidebar();
    expect(button('Orbit')).toBeNull();
    expect(button('File 0')).toBeNull();
    expect(button('New chat')).toBeTruthy();
    expect(button('Chat 0')).toBeTruthy();
  });
});
