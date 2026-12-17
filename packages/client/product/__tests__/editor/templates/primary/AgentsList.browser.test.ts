import '@/styles/index.css';
import '../../../_setup/clientHost';
import { cleanup, screen } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { applyUtilities } from '../../../_setup/applyBrowserUtilities';
import {
  AGENTS_CHAT_DEFAULT_WIDTH,
  AGENTS_CHAT_MIN_WIDTH,
  AGENTS_LIST_WIDTH,
  AgentsChatColumn,
  AgentsList,
} from '@/features/editor/templates/primary/AgentsSidePanel';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { usePanelController, usePanelRevealMotion } from '@/shared/panel';
import {
  AppShell,
  CONTROL_ROW_INSET,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_TRAY_RADIUS,
} from '@/shared/app-shell';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from './_workSpaceHarness';

function AgentPanels({
  chatWidth = AGENTS_CHAT_DEFAULT_WIDTH,
}: {
  chatWidth?: number;
}) {
  const workspace = useWorkSpace();
  const chatPanel = usePanelController({
    side: 'right',
    defaultSize: chatWidth,
  });
  const chatReveal = usePanelRevealMotion(
    workspace.chatOpen,
    chatPanel.state.size,
  );
  const reveal = usePanelRevealMotion(workspace.listOpen, AGENTS_LIST_WIDTH);
  const editorRef = useRef<AiPromptEditorHandle>(null);
  const agentsTrigger = useRef<HTMLButtonElement>(null);
  return createElement(
    'div',
    null,
    createElement(
      'button',
      // eslint-disable-next-line react-hooks/refs -- createElement forwards the ref to the button.
      { ref: agentsTrigger, onClick: workspace.toggleAgents },
      'Agents',
    ),
    createElement(
      'div',
      {
        style: {
          position: 'relative',
          display: 'flex',
          width: 900,
          height: 600,
          pointerEvents: 'none',
        },
      },
      createElement(
        AppShell.WorkSurfaceFrame,
        {
          leftInset: WORK_SURFACE_GUTTER,
          cornerRadius: WORK_SURFACE_TRAY_RADIUS,
          surfaceClassName: 'bg-[var(--app-split-tray-bg)]',
          // eslint-disable-next-line react-hooks/refs -- createElement forwards the ref to the child.
          trailing: createElement(AgentsChatColumn, {
            chatPanel,
            reveal: chatReveal,
            editorRef,
          }),
          trailingWidth: chatReveal.width,
        },
        createElement('div', { style: { pointerEvents: 'auto' } }, 'Canvas'),
      ),
      // eslint-disable-next-line react-hooks/refs -- createElement passes the ref to the child without reading it.
      createElement(AgentsList, { reveal, agentsTrigger }),
    ),
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it.each([0, 30])(
  'fills the history background to the bottom with %i conversations',
  async (count) => {
    const fake = createFakeAgentSessionService();
    const { user } = await renderWithProductData(
      // eslint-disable-next-line react/no-children-prop -- WorkSpaceHarness requires children in its props.
      createElement(WorkSpaceHarness, {
        children: createElement(AgentPanels),
      }),
      {
        agentService: fake.service,
        setup(doc) {
          fake.setSessions(
            Array.from({ length: count }, (_, index) => ({
              sessionId: `chat-${index}`,
              documentId: doc.id,
              model: { id: SCRIPTED_MODEL.id, executionLocation: 'crystal' },
              title: `Conversation ${index}`,
              lastTurn: null,
              createdAt: new Date(0).toISOString(),
            })),
          );
        },
      },
    );
    await user.click(screen.getByRole('button', { name: 'Agents' }));
    await applyUtilities();
    if (count > 0) {
      await screen.findByRole('button', { name: 'Conversation 0' });
      expect(screen.queryByText('Conversation 9')).toBeNull();
      const more = screen.getByRole('button', { name: 'Show more' });
      await user.click(more);
      expect(screen.getByText('Conversation 9')).toBeTruthy();
    }
    const history = screen.getByRole('navigation', { name: 'Chats' });
    const surface = history.querySelector<HTMLElement>('.dashboard-surface')!;
    expect(history.getBoundingClientRect().height).toBe(600);
    expect(surface.getBoundingClientRect().height).toBe(600);
    expect(surface.getBoundingClientRect().bottom).toBe(
      history.getBoundingClientRect().bottom,
    );
    if (count > 0) {
      const list = surface.querySelector<HTMLElement>('.overflow-y-auto')!;
      expect(list.clientHeight).toBeGreaterThan(0);
      expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
      expect(surface.getBoundingClientRect().height).toBe(600);
    }
  },
);

async function renderHistory() {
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
            title: index === 9 ? 'Landing page for Orbit' : `Chat ${index}`,
            lastTurn:
              index === 0 ? { turnId: 't1', status: 'running' as const } : null,
            createdAt: new Date().toISOString(),
          })),
        );
      },
    },
  );
  await user.click(screen.getByRole('button', { name: 'Agents' }));
  const first = await screen.findByRole('button', { name: 'Chat 0' });
  const search = screen.getByRole('searchbox', { name: 'Search chats' });
  const history = screen.getByRole('navigation', { name: 'Chats' });
  await applyUtilities();
  await expect.poll(() => history.getBoundingClientRect().width).toBe(240);
  return { user, first, search, history, fake };
}

it('matches search spacing, height and colors throughout the chat list', async () => {
  const { user, first, search, history } = await renderHistory();
  const field = search.closest('label')!;
  const create = screen.getByRole('button', { name: 'New chat' });
  const heading = screen.getByRole('heading', { name: 'Today' });
  const second = screen.getByRole('button', { name: 'Chat 1' });
  const bounds = field.getBoundingClientRect();
  expect(bounds.top - history.getBoundingClientRect().top).toBe(46);
  expect(bounds.height).toBe(30);
  expect(bounds.width).toBe(222);
  let bottom = bounds.bottom;
  for (const [row, gap] of [
    [create, 4],
    [heading, 12],
    [first, 0],
    [second, 4],
  ] as const) {
    const rect = row.getBoundingClientRect();
    expect(rect.top - bottom).toBe(gap);
    expect(rect.left).toBe(bounds.left);
    expect(rect.width).toBe(bounds.width);
    expect(rect.height).toBe(bounds.height);
    const inset = row === create ? getComputedStyle(field).paddingLeft : '12px';
    expect(getComputedStyle(row).paddingLeft).toBe(inset);
    expect(getComputedStyle(row).paddingRight).toBe(inset);
    expect(getComputedStyle(row).color).toBe(
      getComputedStyle(search, '::placeholder').color,
    );
    bottom = rect.bottom;
  }
  expect(getComputedStyle(create).columnGap).toBe(
    getComputedStyle(field).columnGap,
  );
  await user.click(first);
  await applyUtilities();
  await page.getByRole('button', { name: 'Show chats' }).click();
  const selected = screen.getByRole('button', {
    name: 'Chat 0',
    current: 'page',
  });
  const reopened = screen
    .getByRole('searchbox', { name: 'Search chats' })
    .closest('label')!;
  // The list can unmount while closed. Compile the utilities of the reopened field.
  await applyUtilities();
  try {
    for (const dark of [false, true]) {
      document.documentElement.classList.toggle('dark', dark);
      expect(getComputedStyle(selected).backgroundColor).toBe(
        getComputedStyle(reopened).backgroundColor,
      );
    }
  } finally {
    document.documentElement.classList.remove('dark');
  }
});

it('lists one local Untitled draft immediately and replaces it on the first send', async () => {
  const { user, first, fake } = await renderHistory();
  const draft = () =>
    screen.getByRole('button', { name: 'Untitled', current: 'page' });
  expect(screen.queryByRole('button', { name: 'Untitled' })).toBeNull();
  await user.click(first);
  await applyUtilities();
  await page.getByRole('button', { name: 'Show chats' }).click();
  await applyUtilities();
  const search = screen.getByRole('searchbox', { name: 'Search chats' });
  await user.type(search, 'Orbit');
  const create = screen.getByRole('button', { name: 'New chat' });
  await user.click(create);
  expect((search as HTMLInputElement).value).toBe('');
  expect(draft().closest('section')?.getAttribute('aria-label')).toBe('Today');
  await user.click(create);
  expect(screen.getAllByRole('button', { name: 'Untitled' })).toHaveLength(1);
  expect(fake.service.createSession).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Chat 1' }));
  await user.click(screen.getByRole('button', { name: 'Untitled' }));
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

it('searches all chats, shows activity and keeps the row menu separate from opening the chat', async () => {
  const { user, first, search } = await renderHistory();
  expect(first.querySelector('[data-ai-flow-task-loading]')).toBeTruthy();
  expect(screen.queryByText('Landing page for Orbit')).toBeNull();
  await user.type(search, 'ORBIT');
  expect(screen.queryByText('Chat 0')).toBeNull();
  expect(screen.queryByText('Show more')).toBeNull();
  await page.getByRole('button', { name: 'Landing page for Orbit' }).hover();
  const options = screen.getByRole('button', { name: 'Chat options' });
  expect(getComputedStyle(options).opacity).toBe('1');
  await user.click(options);
  expect(screen.getByRole('menuitem', { name: 'Copy title' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Chat' })).toBeNull();
  await user.keyboard('{Escape}');
  await user.type(search, 'xx');
  expect(screen.getByText('No matching chats')).toBeTruthy();
  await user.clear(search);
  expect(screen.getByRole('heading', { name: 'Today' })).toBeTruthy();
  expect(screen.queryByText('Landing page for Orbit')).toBeNull();
  expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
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

it('keeps the chat inset and its shadow visible on both sides in both themes', async () => {
  const chat = await renderOpenChat();
  const pane = screen.getByRole('region', { name: 'AI conversation' });
  const outer = chat.getBoundingClientRect();
  const inner = pane.getBoundingClientRect();
  const prompt = screen.getByRole('region', { name: 'AI prompt' });
  const send = screen.getByRole('button', { name: 'Send' });
  expect(inner.width).toBe(480);
  expect(inner.left).toBe(outer.left);
  expect(inner.top - outer.top).toBe(WORK_SURFACE_PANE_INSET);
  expect(outer.bottom - inner.bottom).toBe(WORK_SURFACE_PANE_INSET);
  expect(outer.right - inner.right).toBe(WORK_SURFACE_PANE_INSET);
  expect(getComputedStyle(pane).borderRadius).toBe(
    `${WORK_SURFACE_CORNER_RADIUS}px`,
  );

  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  try {
    for (const dark of [false, true]) {
      root.classList.toggle('dark', dark);
      expect(getComputedStyle(pane).backgroundColor).toBe(
        dark ? 'rgb(48, 48, 48)' : 'rgb(255, 255, 255)',
      );
      const tile = dark ? 'rgb(36, 36, 36)' : 'rgb(246, 246, 246)';
      expect(getComputedStyle(prompt).backgroundColor).toBe(tile);
      expect(getComputedStyle(send).backgroundColor).toBe(tile);
      await expectPaneShadow(pane);
    }
  } finally {
    root.classList.toggle('dark', wasDark);
  }
});

it('aligns the chat header controls and title with equal top and side insets', async () => {
  const chat = await renderOpenChat();
  const initialRight = chat.getBoundingClientRect().right;
  await page.getByRole('button', { name: 'Show chats' }).hover();
  await page.getByRole('button', { name: 'New chat' }).click();
  const heading = await screen.findByRole('heading', { name: 'New chat' });
  await expect
    .poll(() => chat.getBoundingClientRect().right)
    .toBe(initialRight);
  const pane = screen.getByRole('region', { name: 'AI conversation' });
  const inner = pane.getBoundingClientRect();
  const close = screen
    .getByRole('button', { name: 'Hide chat' })
    .getBoundingClientRect();
  const toggle = screen
    .getByRole('button', { name: 'Show chats' })
    .getBoundingClientRect();
  const title = heading.getBoundingClientRect();
  expect(getComputedStyle(heading).color).toBe('rgb(107, 107, 107)');
  expect(close.left - inner.left).toBe(CONTROL_ROW_INSET);
  expect(inner.right - toggle.right).toBe(CONTROL_ROW_INSET);
  expect(close.top - inner.top).toBe(CONTROL_ROW_INSET);
  expect(toggle.top).toBe(close.top);
  expect(title.top + title.height / 2).toBe(close.top + close.height / 2);
  expect(title.left - close.right).toBe(10);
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
    expect(getComputedStyle(prompt).borderRadius).toBe('16px');
    expect(getComputedStyle(card).borderRadius).toBe('16px');
    expect(getComputedStyle(send).borderRadius).toBe('6px');
    expect(getComputedStyle(add).borderRadius).toBe('6px');
    expect(getComputedStyle(card).boxShadow).toBe(
      getComputedStyle(pane).boxShadow,
    );
    expect(getComputedStyle(send).color).toBe('rgb(163, 163, 163)');
    expect(getComputedStyle(input, '::before').color).toBe(
      'rgb(115, 115, 115)',
    );
    expect(message.height).toBe(103);
    expect(field.top - message.top).toBe(16);
    expect(field.left - message.left).toBe(16);
    expect(message.right - button.right).toBe(16);
    expect(message.bottom - button.bottom).toBe(12);
    expect(bounds.left - inner.left).toBe(12);
    expect(inner.right - bounds.right).toBe(12);
    expect(inner.bottom - bounds.bottom).toBe(12);
    expect(bounds.bottom - message.bottom).toBe(36);
    expect(add.getBoundingClientRect().top - message.bottom).toBe(6);
  },
);

// A computed box-shadow can still be clipped by the animated reveal.
async function expectPaneShadow(pane: HTMLElement) {
  const frame = pane.closest('[data-work-surface-frame]')!;
  const bounds = frame.getBoundingClientRect();
  const { left, right } = pane.getBoundingClientRect();
  const image = new Image();
  image.src = `data:image/png;base64,${await page.screenshot({ element: frame, save: false })}`;
  await image.decode();
  const strip = document.createElement('canvas');
  strip.width = bounds.width;
  strip.height = 1;
  const ctx = strip.getContext('2d')!;
  ctx.drawImage(image, 0, -bounds.height / 2, bounds.width, bounds.height);
  const row = ctx.getImageData(0, 0, strip.width, 1).data;
  const shade = (x: number) => row[Math.round(x - bounds.left) * 4]!;
  expect(shade(left - 1)).toBeLessThan(shade(left - WORK_SURFACE_PANE_INSET));
  expect(shade(right)).toBeLessThan(shade(right + WORK_SURFACE_PANE_INSET - 1));
}

it('keeps chat in the canvas frame and the list outside it on hover and pin', async () => {
  const chat = await renderOpenChat();
  const frame = chat.closest('[data-work-surface-frame]')!;
  const bounds = chat.getBoundingClientRect();
  const prompt = screen.getByRole('region', { name: 'AI prompt' });
  const toggle = screen.getByRole('button', { name: 'Show chats' });
  const toggleLeft = toggle.getBoundingClientRect().left;
  const canvas = page.getByText('Canvas', { exact: true });
  const show = page.getByRole('button', { name: 'Show chats' });

  await show.hover();
  const list = screen.getByRole('navigation', { name: 'Chats' });
  await applyUtilities();
  const expectOutside = async () => {
    await expect
      .poll(() => list.getBoundingClientRect().width)
      .toBe(AGENTS_LIST_WIDTH);
    expect(frame.contains(chat)).toBe(true);
    expect(frame.contains(list)).toBe(false);
    expect(frame.getBoundingClientRect().right).toBe(
      list.getBoundingClientRect().left,
    );
    expect(chat.getBoundingClientRect().right).toBe(
      bounds.right - AGENTS_LIST_WIDTH,
    );
    expect(prompt.getBoundingClientRect().width).toBe(456);
    expect(prompt.getBoundingClientRect().height).toBe(139);
    expect(toggle.getBoundingClientRect().left).toBe(toggleLeft);
  };
  await expectOutside();
  await page.getByRole('button', { name: 'New chat' }).hover();
  expect(list.inert).toBe(false);
  await canvas.hover();
  await expect.poll(() => list.getBoundingClientRect().width).toBe(0);
  expect(list.inert).toBe(true);

  await show.hover();
  await show.click();
  await canvas.hover();
  await expectOutside();
  await page.getByRole('button', { name: 'Hide chats' }).click();
  await expect
    .poll(() => chat.getBoundingClientRect().right)
    .toBe(bounds.right);
  expect(list.inert).toBe(true);

  // Moving across the replacement icon is still the same visit to the button.
  await show.hover({ position: { x: 4, y: 15 } });
  await show.hover();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await canvas.hover();
  await show.hover();
  await expectOutside();
});

it('keeps the chat resize handle reachable from both sides of the boundary', async () => {
  const chat = await renderOpenChat();
  const handle = screen.getByRole('separator', { name: 'Resize panel' });
  const bounds = chat.getBoundingClientRect();
  for (const offset of [-10, 10]) {
    const target = document.elementFromPoint(
      bounds.left + offset,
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
