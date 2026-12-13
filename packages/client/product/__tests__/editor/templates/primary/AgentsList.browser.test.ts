import '@/styles/index.css';
import '../../../_setup/clientHost';
import { cleanup, screen } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { afterEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import {
  AGENTS_LIST_WIDTH,
  AgentsChatColumn,
  AgentsList,
} from '@/features/editor/templates/primary/AgentsSidePanel';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { usePanelController, usePanelRevealMotion } from '@/shared/panel';
import { AppShell, WORK_SURFACE_GUTTER } from '@/shared/app-shell';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { renderWithProductData } from '../../../_test-utils';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../../features/agent/_fakeAgentSessionService';
import { WorkSpaceHarness } from './_workSpaceHarness';

let styles: HTMLStyleElement | undefined;

async function applyUtilities() {
  const imports: Record<string, string> = {
    tailwindcss: tailwindCss,
    './theme.css': themeCss,
    './preflight.css': preflightCss,
    './utilities.css': utilitiesCss,
  };
  const compiler = await compile(appCss, {
    loadStylesheet: async (id) => {
      const content = imports[id];
      if (!content) throw new Error(`Unexpected stylesheet ${id}`);
      return { path: id, base: '', content };
    },
  });
  styles ??= document.head.appendChild(document.createElement('style'));
  styles.textContent = compiler.build(
    [...document.body.querySelectorAll('[class]')].flatMap((element) => [
      ...element.classList,
    ]),
  );
}

function AgentPanels() {
  const workspace = useWorkSpace();
  const chatPanel = usePanelController({ side: 'right', defaultSize: 420 });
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
  styles?.remove();
  styles = undefined;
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
    if (count > 0)
      await screen.findByRole('button', { name: 'Conversation 29' });
    await applyUtilities();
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

async function renderOpenChat() {
  await page.viewport(1100, 800);
  await renderWithProductData(
    // eslint-disable-next-line react/no-children-prop -- WorkSpaceHarness requires children in its props.
    createElement(WorkSpaceHarness, {
      initialSessionId: 'chat-1',
      children: createElement(AgentPanels),
    }),
    { routed: true },
  );
  await applyUtilities();
  return screen.getByRole('region', { name: 'Chat' });
}

it('keeps chat in the canvas frame and the list outside it on hover and pin', async () => {
  const chat = await renderOpenChat();
  const frame = chat.closest('[data-work-surface-frame]')!;
  const bounds = chat.getBoundingClientRect();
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
