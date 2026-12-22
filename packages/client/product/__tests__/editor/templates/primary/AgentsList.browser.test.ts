import '@/styles/index.css';
import '../../../_setup/clientHost';
import { cleanup, screen, within } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { HOVER_INTENT_MS } from '@repo/shared/react';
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

it('lists one local Untitled draft while it is shown and replaces it on the first send', async () => {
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
  const listed = draft();
  await user.click(create);
  expect(screen.getAllByRole('button', { name: 'Untitled' })).toHaveLength(1);
  expect(draft()).toBe(listed);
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

it('previews the list as a card floating over the chat on hover and pins it beside the chat on click', async () => {
  const chat = await renderOpenChat();
  const frame = chat.closest('[data-work-surface-frame]')!;
  const bounds = chat.getBoundingClientRect();
  const pane = screen
    .getByRole('region', { name: 'AI conversation' })
    .getBoundingClientRect();
  const prompt = screen.getByRole('region', { name: 'AI prompt' });
  const toggle = screen.getByRole('button', { name: 'Show chats' });
  const toggleLeft = toggle.getBoundingClientRect().left;
  const canvas = page.getByText('Canvas', { exact: true });
  const show = page.getByRole('button', { name: 'Show chats' });
  const pinned = document.getElementById(
    toggle.getAttribute('aria-controls')!,
  )!;
  /** Settles on the toggle and waits for the card to slide into place. */
  const peek = async () => {
    await show.hover();
    const shown = await screen.findByRole('navigation', { name: 'Chats' });
    await expect
      .poll(() => shown.getBoundingClientRect().right)
      .toBe(pane.right);
    return shown;
  };

  // The list peeks only once the pointer has settled on the toggle for the app's hover
  // intent, then floats over the chat: nothing moves, the toggle included.
  let entered = 0;
  let appeared = 0;
  toggle.addEventListener(
    'pointerenter',
    () => {
      entered = performance.now();
      const watch = () => {
        if (toggle.getAttribute('aria-expanded') === 'true')
          appeared = performance.now();
        else requestAnimationFrame(watch);
      };
      watch();
    },
    { once: true },
  );
  const preview = await peek();
  expect(appeared - entered).toBeGreaterThanOrEqual(HOVER_INTENT_MS - 1);
  await applyUtilities();
  expect(preview).not.toBe(pinned);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(toggle.getAttribute('aria-controls')).toBe(preview.id);
  expect(frame.contains(preview)).toBe(false);
  const covered = preview.getBoundingClientRect();
  const coveredSearch = within(preview)
    .getByLabelText('Search chats')
    .getBoundingClientRect();
  // It floats over the chat's trailing edge as a card on the chat pane's own corner.
  expect(covered.width).toBe(AGENTS_LIST_WIDTH);
  expect(covered.right).toBe(pane.right);
  expect(covered.top).toBe(pane.top);
  expect(covered.bottom).toBe(pane.bottom);
  const card = preview.firstElementChild!;
  const probe = document.createElement('div');
  probe.style.boxShadow = 'var(--app-raised-shadow)';
  frame.parentElement!.append(probe);
  const raised = getComputedStyle(probe).boxShadow;
  probe.remove();
  expect(raised).not.toBe('none');
  expect(getComputedStyle(card).boxShadow).toBe(raised);
  expect(getComputedStyle(card).borderRadius).toBe(
    getComputedStyle(screen.getByRole('region', { name: 'AI conversation' }))
      .borderTopRightRadius,
  );
  expect(chat.getBoundingClientRect().right).toBe(bounds.right);
  expect(pinned.getBoundingClientRect().width).toBe(0);
  expect(prompt.getBoundingClientRect().width).toBe(456);
  expect(toggle.getBoundingClientRect().left).toBe(toggleLeft);
  // The toggle stays on top of the list it covers, and the pointer moves from it straight
  // onto the list.
  const { left, top, bottom } = toggle.getBoundingClientRect();
  const onToggle = document.elementFromPoint(left + 15, top + 15);
  expect(onToggle !== null && toggle.contains(onToggle)).toBe(true);
  const below = document.elementFromPoint(left + 15, bottom + 1);
  expect(below !== null && preview.contains(below)).toBe(true);
  // The list is drawn above everything in the chat it covers, the composer included.
  const corner = document.elementFromPoint(
    covered.left + 20,
    covered.bottom - 20,
  );
  expect(corner !== null && preview.contains(corner)).toBe(true);
  await page.getByRole('button', { name: 'New chat' }).hover();
  expect(screen.getByRole('navigation', { name: 'Chats' })).toBe(preview);
  // Leaving slides it away, out of reach at once.
  await canvas.hover();
  expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();
  expect(toggle.getAttribute('aria-expanded')).toBe('false');

  // Escape puts the preview away under a stationary pointer.
  await peek();
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('navigation', { name: 'Chats' })).toBeNull();

  // A click pins the list outside the canvas frame, beside the chat.
  await canvas.hover();
  await peek();
  await show.click();
  await expect
    .poll(() => chat.getBoundingClientRect().right)
    .toBe(bounds.right - AGENTS_LIST_WIDTH);
  await canvas.hover();
  const list = screen.getByRole('navigation', { name: 'Chats' });
  expect(list).toBe(pinned);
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
  expect(toggle.getBoundingClientRect().left).toBe(toggleLeft);
  // Pinned, the search starts at the height it had in the card.
  expect(
    within(list).getByLabelText('Search chats').getBoundingClientRect().top,
  ).toBe(coveredSearch.top);
  await page.getByRole('button', { name: 'Hide chats' }).click();
  await expect
    .poll(() => chat.getBoundingClientRect().right)
    .toBe(bounds.right);
  expect(list.inert).toBe(true);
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
