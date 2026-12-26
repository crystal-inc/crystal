import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@/shared/api/queryClient';
import { AgentChat } from '@/features/editor/ui/agent-chat/AgentChat';
import { RouterProvider } from '@/navigation/RouterProvider';
import { installClientHost } from '@/platform/clientHostRegistry';
import { WorkSpaceColumnHeader } from '@/features/editor/templates/primary/WorkSpaceColumn';
import { CHAT_BOX_INSET } from '@/features/editor/ui/agent-chat/chatMetrics';
import { EditorToolBar } from '@/features/editor/templates/primary/EditorToolBar';
import { Toolbar } from '@/features/editor/ui/toolbar';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { CanvasCard, renderWindow } from '../../kit/chrome/window';

/**
 * One agent turn on the Lumen pricing page, rendered by the product's own
 * chat compounds at each moment the landing page plays: empty, sent, reading,
 * editing and done, in the editor's window.
 * Prints JSON: { prompt, title, draft, window, layers, toolbar, background, header, indicator,
 * stages }.
 */
export const PROMPT =
  'Design a pricing page for Lumen with three plans and a yearly toggle.';
const TITLE = 'Lumen pricing page';
/** What a chat is called until its first message is sent. */
const DRAFT = 'New chat';

const payloads = [
  { kind: 'turn.queued', ordinal: 1, text: PROMPT, attachmentIds: [] },
  { kind: 'turn.started', ordinal: 1 },
  {
    kind: 'tool.started',
    step: 0,
    toolCallId: 'read',
    name: 'read',
    subject: null,
    count: 0,
  },
  {
    kind: 'tool.completed',
    toolCallId: 'read',
    name: 'read',
    subject: null,
    count: 0,
    changedIds: [],
  },
  {
    kind: 'tool.started',
    step: 1,
    toolCallId: 'edit',
    name: 'edit',
    subject: 'Pricing — Lumen',
    count: 1,
  },
  {
    kind: 'tool.completed',
    toolCallId: 'edit',
    name: 'edit',
    subject: 'Pricing — Lumen',
    count: 1,
    changedIds: ['pricing'],
  },
  {
    kind: 'message.completed',
    step: 2,
    text: 'Added **Pricing — Lumen**. Three plans built from your Lumen colour and type tokens, with Pro highlighted.\n\n- Monthly and yearly toggle, yearly saves 20%\n- Plan card is one component, three variants\n- Checked contrast and spacing',
  },
  { kind: 'turn.completed' },
];

/** The turn after its first `count` events. Sent and started together; it runs 1m 12s. */
function turnsAfter(count) {
  const events = payloads.slice(0, count);
  return buildAgentChatView({
    timeline: foldAgentEvents(
      EMPTY_AGENT_TIMELINE,
      events.map((payload, index) => ({
        seq: index + 1,
        turnId: 'lumen',
        sessionPath: [],
        createdAt: new Date(
          Date.UTC(2026, 11, 4, 10) +
            Math.round(
              (Math.max(0, index - 1) / (payloads.length - 2)) * 72_000,
            ),
        ).toISOString(),
        payload,
      })),
    ),
    pending: [],
  });
}

const noop = () => {};
const asyncNoop = async () => {};
const ASYNC_ACTIONS = new Set([
  'send',
  'undoTurn',
  'retryTurn',
  'addAttachments',
]);
const MODEL = {
  id: 'device:claude-code-cli:opus',
  displayName: 'Claude Opus 5.5',
  executionLocation: 'device',
  availability: 'available',
  vision: true,
};

function chat(count, running) {
  return {
    state: {
      turns: count ? turnsAfter(count) : [],
      models: [MODEL],
      diagnostics: [],
      selectedModelId: MODEL.id,
      modelLocked: false,
      running,
      sending: false,
      draft: '',
      attachments: [],
      notices: [],
      title: count ? TITLE : null,
      loading: false,
    },
    actions: new Proxy(
      {},
      { get: (_, name) => (ASYNC_ACTIONS.has(name) ? asyncNoop : noop) },
    ),
    meta: {
      sessionId: count ? 'lumen' : null,
      retryableTurnId: null,
      undoableTurnIds: new Set(),
      renderLookImage: () => null,
    },
  };
}

/*
 * The chat reaches for the editor's router (its settings link), as it does
 * inside ProductApp: a host whose address stays on the editor and never
 * moves, since nothing is clicked in a render.
 */
installClientHost({
  navigation: {
    currentPath: () => '/',
    currentQuery: () => '',
    currentHash: () => '',
    replace: () => {},
    push: () => {},
    back: () => {},
    forward: () => {},
    subscribe: () => () => {},
  },
});

/** The chat column's body at one moment: the transcript and the composer. */
function stage(count, running) {
  return renderToStaticMarkup(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider>
        <AgentChat.Provider value={chat(count, running)}>
          <AgentChat.Timeline />
          {/* As AgentChatPanel lays it out. */}
          <div
            className='shrink-0'
            style={{
              paddingInline: CHAT_BOX_INSET,
              paddingBottom: CHAT_BOX_INSET,
            }}
          >
            <AgentChat.Composer />
          </div>
        </AgentChat.Provider>
      </RouterProvider>
    </QueryClientProvider>,
  );
}

const header = renderToStaticMarkup(
  <WorkSpaceColumnHeader
    title={DRAFT}
    close={{ label: 'Close chat', onClose: noop }}
  />,
);

process.stdout.write(
  JSON.stringify({
    prompt: PROMPT,
    title: TITLE,
    draft: DRAFT,
    window: renderWindow({
      sidebarOpen: true,
      chat: DRAFT,
      chats: [
        { title: DRAFT, active: true, works: true },
        { title: 'Mobile and variants' },
        { title: 'Landing page' },
      ],
    }),
    layers: renderToStaticMarkup(<CanvasCard label='Layers' />),
    toolbar: renderToStaticMarkup(
      <Toolbar.Provider orientation='horizontal'>
        <EditorToolBar />
      </Toolbar.Provider>,
    ),
    background: PANE_TRAY_FILL,
    header,
    // The indicator the canvas shows on the label of a frame being worked on.
    indicator: renderToStaticMarkup(<AgentWorkIndicator size='small' />),
    stages: {
      empty: stage(0, false),
      sent: stage(2, true),
      reading: stage(3, true),
      editing: stage(5, true),
      done: stage(payloads.length, false),
    },
  }),
);
