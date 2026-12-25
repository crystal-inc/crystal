import '@/styles/index.css';
import '../../../_setup/clientHost';
import { cleanup, screen, within } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { applyUtilities } from '../../../_setup/applyBrowserUtilities';
import {
  AGENTS_CHAT_DEFAULT_WIDTH,
  AGENTS_CHAT_MIN_WIDTH,
  AgentsChatColumn,
} from '@/features/editor/templates/primary/AgentsSidePanel';
import { NewChatRow } from '@/features/editor/templates/primary/projects-sidebar/NewChatRow';
import { OpenFileChats } from '@/features/editor/templates/primary/projects-sidebar/OpenFileChats';
import { ProjectsSidebar } from '@/features/editor/templates/primary/projects-sidebar/ProjectsSidebar';
import { FilePanelColumn } from '@/features/editor/templates/primary/FilePanelColumn';
import { TopBarFilePanels } from '@/features/editor/templates/primary/TopBarFilePanels';
import { useProjectsSidebarPanel } from '@/features/editor/templates/primary/projects-sidebar/useProjectsSidebarPanel';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { usePanelController, usePanelRevealMotion } from '@/shared/panel';
import {
  AppShell,
  WORK_SURFACE_GUTTER,
  WORK_SURFACE_HEADER_HEIGHT,
} from '@/shared/app-shell';
import { HEADER_CONTROL_HEIGHT } from '@/shared/app-shell/headerRow';
import {
  CHAT_BOX_INSET,
  CHAT_BOX_PADDING,
  CHAT_TEXT_INSET,
} from '@/features/editor/ui/agent-chat/chatMetrics';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from './_workSpaceHarness';

// Account authentication is covered by ProductApp.
vi.mock('@/features/auth/account-menu/AccountMenu', () => ({
  AccountMenu: () => null,
}));

function AgentPanels({
  chatWidth = AGENTS_CHAT_DEFAULT_WIDTH,
}: {
  chatWidth?: number;
}) {
  const workspace = useWorkSpace();
  const chatPanel = usePanelController({
    side: 'left',
    defaultSize: chatWidth,
  });
  const chatReveal = usePanelRevealMotion(
    workspace.chatOpen,
    chatPanel.state.size,
  );
  const filePanel = usePanelController({
    side: 'right',
    defaultSize: 340,
  });
  const filePanelReveal = usePanelRevealMotion(
    workspace.filePanelOpen,
    filePanel.state.size,
  );
  const sidebar = useProjectsSidebarPanel();
  const editorRef = useRef<AiPromptEditorHandle>(null);
  return createElement(
    'div',
    null,
    createElement('button', { onClick: workspace.toggleChat }, 'Agents'),
    createElement(TopBarFilePanels),
    createElement(
      'div',
      {
        style: {
          position: 'relative',
          display: 'flex',
          width: 1000,
          height: 600,
          pointerEvents: 'none',
        },
      },
      createElement(
        ProjectsSidebar,
        {
          sidebar,
          onHome: () => {},
          actions: createElement(NewChatRow),
        },
        createElement(OpenFileChats),
      ),
      createElement(
        AppShell.WorkSurfaceFrame,
        {
          leftInset: WORK_SURFACE_GUTTER,
          surfaceClassName: 'bg-[var(--app-split-tray-bg)]',
          // eslint-disable-next-line react-hooks/refs -- createElement forwards the ref to the child.
          leading: createElement(AgentsChatColumn, {
            chatPanel,
            reveal: chatReveal,
            editorRef,
          }),
          leadingWidth: chatReveal.width,
          trailing: createElement(FilePanelColumn, {
            panel: {
              ...filePanel,
              actions: { ...filePanel.actions, toggle: workspace.showTokens },
            },
            reveal: filePanelReveal,
          }),
          trailingWidth: filePanelReveal.width,
        },
        createElement('div', { style: { pointerEvents: 'auto' } }, 'Canvas'),
      ),
    ),
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function renderChats() {
  await page.viewport(1100, 800);
  const fake = createFakeAgentSessionService();
  const { user } = await renderWithProductData(
    // eslint-disable-next-line react/no-children-prop -- the harness takes the panels as children.
    createElement(WorkSpaceHarness, { children: createElement(AgentPanels) }),
    {
      routed: true,
      agentService: fake.service,
      setup(doc) {
        fake.setSessions(
          Array.from({ length: 10 }, (_, index) => ({
            sessionId: `chat-${index}`,
            documentId: doc.id,
            model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
            title: `Chat ${index}`,
            lastTurn: null,
            createdAt: new Date().toISOString(),
          })),
        );
      },
    },
  );
  const first = await screen.findByRole('button', { name: 'Chat 0' });
  await applyUtilities();
  return { user, first, fake };
}

it('lists one local Untitled draft while it is shown and replaces it on the first send', async () => {
  const { user, first, fake } = await renderChats();
  const draft = () =>
    screen.getByRole('button', { name: 'Untitled', current: 'page' });
  expect(screen.queryByRole('button', { name: 'Untitled' })).toBeNull();
  await user.click(first);
  const create = screen.getByRole('button', { name: 'New chat' });
  await user.click(create);
  expect(draft()).toBeTruthy();
  await user.click(create);
  expect(screen.getAllByRole('button', { name: 'Untitled' })).toHaveLength(1);
  expect(fake.service.createSession).not.toHaveBeenCalled();
  // Another chat drops the unsent one; New chat lists it again, still only once.
  await user.click(screen.getByRole('button', { name: 'Chat 1' }));
  expect(screen.queryByRole('button', { name: 'Untitled' })).toBeNull();
  await user.click(create);
  expect(screen.getAllByRole('button', { name: 'Untitled' })).toHaveLength(1);
  expect(draft()).toBeTruthy();
  await applyUtilities();
  const composer = page.getByRole('textbox', { name: 'Ask AI' });
  let release!: () => void;
  const delivery = new Promise<void>((resolve) => {
    release = resolve;
  });
  const send = fake.service.sendMessage;
  fake.service.sendMessage = vi.fn(async (input) => {
    await delivery;
    return send(input);
  });
  await composer.fill('Draft a page');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => fake.service.sendMessage).toHaveBeenCalledOnce();
  const session = await fake.service.listSessions(
    vi.mocked(fake.service.createSession).mock.calls[0]![0].documentId,
  );
  // Session creation invalidates the list before the first send has finished.
  fake.setSessions([
    session[0]!,
    { ...session[1]!, title: 'Updated chat' },
    ...session.slice(2),
  ]);
  await screen.findByRole('button', { name: 'Updated chat' });
  expect(screen.getAllByRole('button', { name: 'Untitled' })).toHaveLength(1);
  release();
  await expect.poll(() => send).toHaveBeenCalledOnce();
  fake.setSessions([
    { ...session[0]!, title: 'Draft a page' },
    ...session.slice(1),
  ]);
  await screen.findByRole('button', { name: 'Draft a page', current: 'page' });
  expect(screen.queryByRole('button', { name: 'Untitled' })).toBeNull();
});

async function renderOpenChat(chatWidth = AGENTS_CHAT_DEFAULT_WIDTH) {
  await page.viewport(1100, 800);
  await renderWithProductData(
    // eslint-disable-next-line react/no-children-prop -- WorkSpaceHarness requires children in its props.
    createElement(WorkSpaceHarness, {
      initialSessionId: 'chat-1',
      children: createElement(AgentPanels, { chatWidth }),
    }),
    { routed: true },
  );
  await applyUtilities();
  return screen.getByRole('region', { name: 'Chat' });
}

it('fills the container beside the canvas, a line between them, in both themes', async () => {
  const chat = await renderOpenChat();
  const pane = screen.getByRole('region', { name: 'AI conversation' });
  const outer = chat.getBoundingClientRect();
  const inner = pane.getBoundingClientRect();
  const prompt = screen.getByRole('region', { name: 'AI prompt' });
  const send = screen.getByRole('button', { name: 'Send' });
  // 380px of chat, and the line.
  expect(outer.width).toBe(381);
  expect(inner.left).toBe(outer.left);
  expect(inner.top).toBe(outer.top);
  expect(inner.bottom).toBe(outer.bottom);
  expect(inner.right).toBe(outer.right - 1);
  expect(getComputedStyle(pane).borderRadius).toBe('0px');
  expect(getComputedStyle(pane.parentElement!).borderRightWidth).toBe('1px');

  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  try {
    for (const dark of [false, true]) {
      root.classList.toggle('dark', dark);
      expect(getComputedStyle(chat).backgroundColor).toBe(
        dark ? 'rgb(42, 42, 42)' : 'rgb(255, 255, 255)',
      );
      expect(getComputedStyle(prompt).backgroundColor).toBe(
        dark ? 'rgb(26, 26, 26)' : 'rgb(250, 250, 250)',
      );
      // A white card on the grey tray; its button is raised as every field is.
      expect(getComputedStyle(prompt.firstElementChild!).backgroundColor).toBe(
        dark ? 'rgb(42, 42, 42)' : 'rgb(255, 255, 255)',
      );
      expect(getComputedStyle(send).backgroundColor).toBe(
        dark ? 'rgb(42, 42, 42)' : 'rgb(252, 252, 252)',
      );
    }
  } finally {
    root.classList.toggle('dark', wasDark);
  }
});

it('opens Tokens at the other side of the canvas, on the same surface and row', async () => {
  const chat = await renderOpenChat();
  await page.getByRole('button', { name: 'Tokens' }).click();
  // The column, around the panel's own region of that name.
  const tokens = screen.getAllByRole('region', { name: 'Tokens' })[0]!;
  await expect.poll(() => tokens.getBoundingClientRect().width).toBe(340);
  const frame = document
    .querySelector('[data-work-surface-frame-surface]')!
    .getBoundingClientRect();
  const canvas = document
    .querySelector('[data-work-surface-work-area]')!
    .getBoundingClientRect();
  expect(chat.getBoundingClientRect().left).toBe(frame.left);
  expect(canvas.left).toBe(chat.getBoundingClientRect().right);
  expect(canvas.right).toBe(tokens.getBoundingClientRect().left);
  expect(tokens.getBoundingClientRect().right).toBe(frame.right);
  const body = tokens.querySelector('header')!.parentElement!;
  expect(getComputedStyle(body).borderLeftWidth).toBe('1px');
  expect(getComputedStyle(body).borderRightWidth).toBe('0px');
  expect(getComputedStyle(tokens).backgroundColor).toBe(
    getComputedStyle(chat).backgroundColor,
  );
  const row = (region: HTMLElement) =>
    region.querySelector('header')!.getBoundingClientRect();
  expect(row(tokens).top).toBe(row(chat).top);
  expect(row(tokens).height).toBe(row(chat).height);
});

it('aligns the chat header controls and title with equal top and side insets', async () => {
  const chat = await renderOpenChat();
  const initialLeft = chat.getBoundingClientRect().left;
  await page.getByRole('button', { name: 'New chat' }).click();
  const heading = await screen.findByRole('heading', { name: 'New chat' });
  await expect.poll(() => chat.getBoundingClientRect().left).toBe(initialLeft);
  const pane = screen.getByRole('region', { name: 'AI conversation' });
  const inner = pane.getBoundingClientRect();
  const close = screen
    .getByRole('button', { name: 'Hide chat' })
    .getBoundingClientRect();
  const title = heading.getBoundingClientRect();
  const header = heading.closest('header')!.getBoundingClientRect();
  expect(header.height).toBe(WORK_SURFACE_HEADER_HEIGHT);
  expect(close.left - inner.left).toBe(CHAT_BOX_PADDING);
  // The cross itself, not its button, stands over the chat's texts.
  const cross = screen
    .getByRole('button', { name: 'Hide chat' })
    .querySelector('svg')!
    .getBoundingClientRect();
  expect(cross.left - inner.left).toBe(CHAT_BOX_PADDING + 4);
  expect(close.top - inner.top).toBe(
    (WORK_SURFACE_HEADER_HEIGHT - HEADER_CONTROL_HEIGHT) / 2,
  );
  expect(title.top + title.height / 2).toBe(close.top + close.height / 2);
  expect(title.left - close.right).toBe(8);
});

it.each([AGENTS_CHAT_MIN_WIDTH, AGENTS_CHAT_DEFAULT_WIDTH])(
  'keeps the attachment strip below the rounded chat card in a %ipx panel',
  async (width) => {
    await renderOpenChat(width);
    const pane = screen.getByRole('region', { name: 'AI conversation' });
    const prompt = screen.getByRole('region', { name: 'AI prompt' });
    const add = screen.getByRole('button', { name: 'Add' });
    const send = screen.getByRole('button', { name: 'Send' });
    const card = prompt.firstElementChild!;
    const inner = pane.getBoundingClientRect();
    const bounds = prompt.getBoundingClientRect();
    const message = card.getBoundingClientRect();
    const input = screen.getByRole('textbox', { name: 'Ask AI' });
    const field = input.getBoundingClientRect();
    const button = send.getBoundingClientRect();
    expect(getComputedStyle(prompt).borderRadius).toBe('12px');
    expect(getComputedStyle(card).borderRadius).toBe('12px');
    expect(getComputedStyle(send).borderRadius).toBe('8px');
    expect(getComputedStyle(add).borderRadius).toBe('6px');
    // The tray lies flat and the card floats over it on the same soft edge; the
    // button has the stronger edge every control has.
    const edge = 'rgba(0, 0, 0, 0.06) 0px 0px 0px 1px inset';
    expect(getComputedStyle(prompt).boxShadow).toBe(edge);
    expect(getComputedStyle(card).boxShadow).toBe(
      `${edge}, rgba(0, 0, 0, 0.05) 0px 4px 12px 0px`,
    );
    expect(getComputedStyle(send).boxShadow).toBe(
      'rgba(0, 0, 0, 0.1) 0px 0px 0px 1px inset',
    );
    expect(getComputedStyle(send).color).toBe('rgb(163, 163, 163)');
    expect(getComputedStyle(input, '::before').color).toBe(
      'rgb(115, 115, 115)',
    );
    expect(message.height).toBe(99);
    expect(field.top - message.top).toBe(CHAT_BOX_PADDING);
    expect(field.left - inner.left).toBe(CHAT_TEXT_INSET);
    expect(message.right - button.right).toBe(8);
    expect(message.bottom - button.bottom).toBe(8);
    expect(bounds.left - inner.left).toBe(CHAT_BOX_INSET);
    expect(inner.right - bounds.right).toBe(CHAT_BOX_INSET);
    expect(inner.bottom - bounds.bottom).toBe(CHAT_BOX_INSET);
    expect(bounds.bottom - message.bottom).toBe(36);
    expect(add.getBoundingClientRect().top - message.bottom).toBe(6);
  },
);

it('ends a sent message over the prompt under it in a short conversation', async () => {
  const { user, first } = await renderChats();
  await user.click(first);
  await applyUtilities();
  await page.getByRole('textbox', { name: 'Ask AI' }).fill('Draft a page');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const log = await screen.findByRole('log', { name: 'Agent conversation' });
  const text = await within(log).findByText('Draft a page');
  await applyUtilities();
  const pane = screen
    .getByRole('region', { name: 'AI conversation' })
    .getBoundingClientRect();
  const bubble = text.closest('.ml-auto')!;
  await expect
    .poll(() => pane.right - bubble.getBoundingClientRect().right)
    .toBe(CHAT_TEXT_INSET);
  // WebKit, the app's own engine, keeps the scrollbar's place only for this.
  expect(getComputedStyle(log.parentElement!).overflowY).toBe('scroll');
});

it('keeps the chat resize handle reachable from both sides of the boundary', async () => {
  const chat = await renderOpenChat();
  const handle = screen.getByRole('separator', { name: 'Resize panel' });
  const bounds = chat.getBoundingClientRect();
  for (const offset of [-10, 10]) {
    const target = document.elementFromPoint(
      bounds.right + offset,
      bounds.top + 150,
    );
    expect(
      target === handle || (target !== null && handle.contains(target)),
      JSON.stringify({
        offset,
        bounds: bounds.toJSON(),
        handle: handle.getBoundingClientRect().toJSON(),
        target: target?.outerHTML.slice(0, 400),
      }),
    ).toBe(true);
  }
});
