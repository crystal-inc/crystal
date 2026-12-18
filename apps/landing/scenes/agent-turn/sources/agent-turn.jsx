import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '@/shared/api/queryClient';
import { AgentChat } from '@/features/editor/ui/agent-chat/AgentChat';
import { RouterProvider } from '@/navigation/RouterProvider';
import { installClientHost } from '@/platform/clientHostRegistry';
import { PanelRightOpen, X } from '@repo/ui-kit/icons';
import { AgentWorkIndicator } from '@/features/agent/ui/AgentWorkIndicator';
import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import {
  APP_SHELL_BAR_HEIGHT,
  CONTROL_HEIGHT,
  WORK_SURFACE_PANE_INSET,
} from '@/shared/app-shell/metrics';

/**
 * One agent turn on the Lumen pricing page, rendered by the product's own
 * chat compounds at each moment the landing page plays: empty, sent, reading,
 * editing and done. Prints JSON: { prompt, title, header, indicator, stages }.
 */
export const PROMPT =
  'Design a pricing page for Lumen with three plans and a yearly toggle.';
const TITLE = 'Pricing page for Lumen';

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
          <div className='shrink-0 px-3 pb-3'>
            <AgentChat.Composer />
          </div>
        </AgentChat.Provider>
      </RouterProvider>
    </QueryClientProvider>,
  );
}

/* The header of the editor's chat column (templates/primary/AgentsSidePanel). */
const HEADER_TOP =
  WORK_SURFACE_PANE_INSET + (APP_SHELL_BAR_HEIGHT - CONTROL_HEIGHT) / 2;
const HEADER_BUTTON_CLASS =
  'flex size-[30px] shrink-0 items-center justify-center rounded-[9px] text-app-label-muted';
const header = renderToStaticMarkup(
  <header
    className='flex shrink-0 items-center gap-2.5 px-2'
    style={{
      paddingBlock: HEADER_TOP,
      paddingRight: 8,
      height: HEADER_TOP * 2 + CONTROL_HEIGHT,
    }}
  >
    <span className={HEADER_BUTTON_CLASS}>
      <X aria-hidden='true' size={16} strokeWidth={1.5} />
    </span>
    <h2
      className='min-w-0 flex-1 text-label font-[420] text-app-label-muted'
      data-chat-title
    >
      New chat
    </h2>
    <span className={HEADER_BUTTON_CLASS}>
      <PanelRightOpen aria-hidden='true' size={16} strokeWidth={1.5} />
    </span>
  </header>,
);

process.stdout.write(
  JSON.stringify({
    prompt: PROMPT,
    title: TITLE,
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
