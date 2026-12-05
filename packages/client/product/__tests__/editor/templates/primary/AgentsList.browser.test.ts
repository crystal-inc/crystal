import '@/styles/index.css';
import '../../../_setup/clientHost';
import { cleanup, screen } from '@testing-library/react';
import { createElement, useRef } from 'react';
import { afterEach, expect, it } from 'vitest';
import { page } from '@vitest/browser/context';
import { compile } from 'tailwindcss';
import appCss from '@/styles/index.css?raw';
import tailwindCss from 'tailwindcss/index.css?raw';
import themeCss from 'tailwindcss/theme.css?raw';
import preflightCss from 'tailwindcss/preflight.css?raw';
import utilitiesCss from 'tailwindcss/utilities.css?raw';
import {
  AgentsChatColumn,
  AgentsList,
} from '@/features/editor/templates/primary/AgentsSidePanel';
import { useWorkSpace } from '@/features/editor/templates/primary/WorkSpaceContext';
import { usePanelController, usePanelRevealMotion } from '@/shared/panel';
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
  styles = document.head.appendChild(document.createElement('style'));
  styles.textContent = compiler.build(
    [...document.body.querySelectorAll('[class]')].flatMap((element) => [
      ...element.classList,
    ]),
  );
}

function Chat() {
  const workspace = useWorkSpace();
  const chatPanel = usePanelController({ side: 'right', defaultSize: 420 });
  const reveal = usePanelRevealMotion(workspace.chatOpen, chatPanel.state.size);
  const editorRef = useRef<AiPromptEditorHandle>(null);
  return createElement(
    'div',
    { style: { display: 'flex', width: 900, height: 600 } },
    createElement('div', { style: { flex: 1 } }, 'Canvas'),
    // eslint-disable-next-line react-hooks/refs -- createElement passes the ref to the child without reading it.
    createElement(AgentsChatColumn, {
      chatPanel,
      reveal,
      editorRef,
      onOpenCodeMode() {},
      onOpenDesignMode() {},
    }),
  );
}

function History() {
  const workspace = useWorkSpace();
  const reveal = usePanelRevealMotion(workspace.listOpen, 240);
  return createElement(
    'div',
    null,
    createElement('button', { onClick: workspace.toggleList }, 'Open history'),
    createElement(
      'div',
      { style: { width: 240, height: 600 } },
      createElement(AgentsList, { reveal }),
    ),
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  styles?.remove();
});

it.each([0, 30])(
  'fills the history background to the bottom with %i conversations',
  async (count) => {
    const fake = createFakeAgentSessionService();
    const { user } = await renderWithProductData(
      // eslint-disable-next-line react/no-children-prop -- WorkSpaceHarness requires children in its props.
      createElement(WorkSpaceHarness, {
        children: createElement(History),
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
    await user.click(screen.getByRole('button', { name: 'Open history' }));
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

it('keeps the chat resize handle reachable from both sides of the boundary', async () => {
  await page.viewport(1100, 800);
  await renderWithProductData(
    // eslint-disable-next-line react/no-children-prop -- WorkSpaceHarness requires children in its props.
    createElement(WorkSpaceHarness, {
      initialSessionId: 'chat-1',
      children: createElement(Chat),
    }),
  );
  await applyUtilities();
  const chat = screen.getByRole('region', { name: 'Chat' });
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
