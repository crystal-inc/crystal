import { StrictMode, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AgentChatImageInspection } from '@/features/editor/ui/agent-chat/AgentChatImageInspection';
import type {
  AgentTimelineEvent as AgentSessionEvent,
  AgentTimelineEventPayload as AgentSessionEventPayload,
} from '@/features/agent/domain/agentTimeline';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  beforeAll,
  afterEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { installEmbeddedBrowserFixture } from '@test/_embeddedBrowserFixture';
import {
  AgentChat,
  type AgentChatContextValue,
} from '@/features/editor/ui/agent-chat';

import {
  buildAgentChatView,
  type AgentChatItemView,
} from '@/features/agent/domain/agentChatView';
import {
  EMPTY_AGENT_TIMELINE,
  foldAgentEvents,
} from '@/features/agent/domain/agentTimeline';

const actions: AgentChatContextValue['actions'] = {
  setDraft: vi.fn(),
  send: vi.fn(async () => true),
  stop: vi.fn(),
  addAttachments: vi.fn(async () => {}),
  addPickedFiles: vi.fn(),
  syncDraftAttachments: vi.fn(),
  attachLink: vi.fn(),
  removeAttachment: vi.fn(),
  undoTurn: vi.fn(async () => {}),
  retryConnection: vi.fn(),
  retryTurn: vi.fn(async () => true),
  selectModel: vi.fn(),
  selectLayers: vi.fn(),
  zoomToFrame: vi.fn(),
  reloadModels: vi.fn(),
  dismissNotice: vi.fn(),
};

function value(): AgentChatContextValue {
  return {
    state: {
      turns: [],
      models: [],
      diagnostics: [],
      selectedModelId: '',
      modelLocked: false,
      running: false,
      sending: false,
      draft: '',
      attachments: [],
      notices: [],
      title: null,
      loading: false,
    },
    actions,
    meta: {
      sessionId: 's1',
      retryableTurnId: null,
      undoableTurnIds: new Set(),
      renderLookImage: (ref) => <span>{ref}</span>,
    },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

beforeAll(() => {
  if (!document.elementFromPoint) document.elementFromPoint = () => null;
  Range.prototype.getClientRects ??= () =>
    Object.assign([], { item: () => null });
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

describe('AgentChat compounds', () => {
  it('shows mode history with the same row and spacing as tool calls', () => {
    const base = value();
    const events: AgentSessionEventPayload[] = [
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Before toggling',
        attachmentIds: [],
      },
      {
        kind: 'tool.started',
        step: 1,
        toolCallId: 'edit',
        name: 'edit',
        subject: null,
        count: 0,
      },
      {
        kind: 'turn.queued',
        ordinal: 2,
        text: 'After toggling',
        attachmentIds: [],
      },
    ];
    const timeline = foldAgentEvents(
      EMPTY_AGENT_TIMELINE,
      events.map((payload, index) => ({
        seq: index + 1,
        turnId: index < 2 ? 'turn-0' : 'turn-1',
        sessionPath: [],
        createdAt: index < 2 ? '2026-11-07T12:00:00Z' : '2026-11-07T12:00:02Z',
        payload,
      })),
    );
    render(
      <AgentChat.Provider
        value={{
          ...base,
          state: {
            ...base.state,
            turns: buildAgentChatView({ timeline, pending: [] }),
          },
          meta: {
            ...base.meta,
            modeChanges: [
              {
                id: 'mode-code',
                mode: 'code',
                afterTurnId: 'turn-0',
                createdAtMs: Date.parse('2026-11-07T12:00:01Z'),
              },
              {
                id: 'mode-design',
                mode: 'design',
                afterTurnId: null,
                createdAtMs: Date.parse('2026-11-07T12:00:01Z'),
              },
            ],
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const log = screen.getByRole('log');
    const [firstTurn, nextTurn] = Array.from(log.children);
    expect(log.children).toHaveLength(2);
    expect(firstTurn?.textContent).toContain('Before toggling');
    expect(nextTurn?.textContent).toContain('After toggling');
    const editing = within(log).getByRole('group', { name: 'Editing' });
    const code = within(log).getByRole('group', { name: 'Entering Code mode' });
    const design = within(log).getByRole('group', { name: 'Entering Design mode' });
    expect(code.closest('li')).toBe(firstTurn);
    expect(code.nextElementSibling).toBe(design);
    expect(code.className).toBe(editing.className);
    expect(design.className).toBe(editing.className);
    expect(code.parentElement?.classList.contains('gap-1.5')).toBe(true);
    expect(
      editing.parentElement?.parentElement?.classList.contains('gap-1.5'),
    ).toBe(true);
    expect(within(log).queryByRole('button', { name: 'Open' })).toBeNull();
    expect(log.querySelectorAll('.ai-chat-component')).toHaveLength(0);
  });

  it('shows agent work and questions while omitting the technical startup bubble', () => {
    const base = value();
    const events: AgentSessionEventPayload[] = [
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Technical preview instructions',
        presentation: 'hidden',
        attachmentIds: [],
      },
      { kind: 'turn.started', ordinal: 1 },
      { kind: 'message.completed', step: 0, text: 'Which app should I start?' },
    ];
    const timeline = foldAgentEvents(
      EMPTY_AGENT_TIMELINE,
      events.map((payload, index) => ({
        seq: index + 1,
        turnId: 'setup',
        sessionPath: [],
        createdAt: '2026-11-07T12:00:00Z',
        payload,
      })),
    );
    render(
      <AgentChat.Provider
        value={{
          ...base,
          state: {
            ...base.state,
            running: true,
            turns: buildAgentChatView({ timeline, pending: [] }),
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.queryByText('Technical preview instructions')).toBeNull();
    expect(screen.getByRole('group', { name: 'Agent activity' })).toBeTruthy();
    expect(screen.getByRole('timer').textContent).toContain('Working');
    expect(screen.getByText('Which app should I start?')).toBeTruthy();
  });

  it('makes URLs clickable in terminal provider errors', () => {
    const chat = value();
    const payloads: AgentSessionEventPayload[] = [
      {
        kind: 'turn.queued',
        ordinal: 1,
        text: 'Make a hero',
        attachmentIds: [],
      },
      { kind: 'turn.started', ordinal: 1 },
      {
        kind: 'turn.failed',
        code: 'model-failed',
        failureMessage: 'See https://example.com/account/limits.',
      },
    ];
    const turns = buildAgentChatView({
      timeline: foldAgentEvents(
        EMPTY_AGENT_TIMELINE,
        payloads.map((payload, index) => ({
          seq: index + 1,
          turnId: 'link-error',
          sessionPath: [],
          createdAt: '2026-11-08T10:00:00Z',
          payload,
        })),
      ),
      pending: [],
    });
    render(
      <AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns } }}>
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(
      screen
        .getByRole('link', { name: 'https://example.com/account/limits' })
        .getAttribute('href'),
    ).toBe('https://example.com/account/limits');
    expect(
      screen
        .getByRole('link', { name: 'https://example.com/account/limits' })
        .getAttribute('data-link-target'),
    ).toBe('external');
  });

  it('shows queued steering below live work and moves it above the next reply on delivery', () => {
    const base = value();
    const events: AgentSessionEventPayload[] = [
      { kind: 'turn.queued', ordinal: 1, text: 'Explain', attachmentIds: [] },
      { kind: 'turn.started', ordinal: 1 },
      {
        kind: 'message.delta',
        messageId: 'before',
        step: 0,
        attempt: 1,
        delta: 'An out',
      },
      {
        kind: 'message.received',
        pending: true,
        messageId: 'follow',
        text: 'Use blue',
        attachmentIds: [],
      },
      { kind: 'message.completed', step: 0, text: 'An outline.' },
    ];
    const content = () => (
      <AgentChat.Provider
        value={{
          ...base,
          state: {
            ...base.state,
            turns: buildAgentChatView({
              timeline: foldAgentEvents(
                EMPTY_AGENT_TIMELINE,
                events.map((payload, index) => ({
                  seq: index + 1,
                  turnId: 'turn',
                  sessionPath: [],
                  createdAt: '2026-10-29T10:00:00Z',
                  payload,
                })),
              ),
              pending: [],
            }),
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>
    );
    const { rerender } = render(content());
    const work = screen.getByRole('group', { name: 'Agent activity' });
    const outline = screen.getByText('An outline.');
    expect(work.contains(outline)).toBe(true);
    expect(
      work.compareDocumentPosition(screen.getByText('Use blue')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    events.push(
      { kind: 'message.delivered', messageId: 'follow' },
      { kind: 'message.completed', step: 1, text: 'The outline is blue.' },
    );
    rerender(content());
    const followUp = screen.getByText('Use blue');
    expect(screen.getAllByText('Use blue')).toHaveLength(1);
    expect(work.contains(followUp)).toBe(true);
    expect(
      outline.compareDocumentPosition(followUp) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const reply = screen.getByText(
      (_, element) =>
        element?.tagName === 'P' &&
        element.textContent === 'The outline is blue.',
    );
    expect(
      followUp.compareDocumentPosition(reply) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each([false, true])(
    'reveals new replies through batched completion (existing live text: %s)',
    (existingText) => {
      let timeline = EMPTY_AGENT_TIMELINE;
      let seq = 0;
      const append = (...payloads: AgentSessionEventPayload[]) => {
        timeline = foldAgentEvents(
          timeline,
          payloads.map((payload) => ({
            seq: ++seq,
            turnId: 'reveal-turn',
            sessionPath: [],
            createdAt: '2026-10-27T10:00:00.000Z',
            payload,
          })),
        );
      };
      const base = value();
      const content = () => (
        <StrictMode>
          <AgentChat.Provider
            value={{
              ...base,
              state: {
                ...base.state,
                turns: buildAgentChatView({ timeline, pending: [] }),
              },
            }}
          >
            <AgentChat.Timeline />
          </AgentChat.Provider>
        </StrictMode>
      );
      const view = render(content());
      append(
        { kind: 'turn.queued', ordinal: 1, text: 'Write', attachmentIds: [] },
        { kind: 'turn.started', ordinal: 1 },
      );
      if (existingText) {
        view.rerender(content());
        append({ kind: 'message.delta', step: 0, attempt: 1, delta: 'Hello ' });
        view.rerender(content());
        expect(
          view.container
            .querySelector('[data-ai-chat-tail]')
            ?.getAttribute('style'),
        ).toContain('--sd-duration: 280ms');
      }
      append(
        {
          kind: 'message.delta',
          step: 0,
          attempt: 1,
          delta: existingText ? 'friend' : 'Hello friend',
        },
        { kind: 'message.completed', step: 0, text: 'Hello friend' },
        { kind: 'turn.completed' },
      );
      view.rerender(content());
      expect(
        view.container.querySelector('[data-ai-chat-tail]')?.textContent,
      ).toBe('friend');
      expect(
        view.container
          .querySelector('[data-ai-chat-tail]')
          ?.getAttribute('style'),
      ).toContain('--sd-duration: 280ms');
      expect(view.container.querySelector('p')?.textContent).toBe('Write');
      view.unmount();
      const restored = render(content());
      expect(restored.container.querySelector('[data-sd-animate]')).toBeNull();
    },
  );

  it('keeps a different session snapshot quiet when the timeline stays mounted', () => {
    const base = value();
    const view = render(
      <AgentChat.Provider value={base}>
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    view.rerender(
      <AgentChat.Provider
        value={{
          ...base,
          meta: { ...base.meta, sessionId: 'another-session' },
          state: {
            ...base.state,
            turns: [
              {
                turnId: 'historic',
                userText: null,
                attachmentCount: 0,
                pending: false,
                phase: 'completed',
                timing: null,
                outcome: null,
                items: [
                  {
                    kind: 'text',
                    key: 'historic-text',
                    text: 'Already finished',
                    streaming: false,
                  },
                ],
              },
            ],
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent === 'Already finished',
      ),
    ).toBeTruthy();
    expect(view.container.querySelector('[data-sd-animate]')).toBeNull();
  });

  it('keeps restored active text quiet and reveals subsequent live additions', () => {
    const base = value();
    const turn = {
      turnId: 'restored',
      userText: null,
      attachmentCount: 0,
      pending: false,
      phase: 'running' as const,
      timing: null,
      outcome: null,
      items: [
        {
          kind: 'text' as const,
          key: 'text',
          text: 'Restored text',
          streaming: true,
        },
      ],
    };
    const content = (text: string) => (
      <AgentChat.Provider
        value={{
          ...base,
          state: {
            ...base.state,
            turns: [{ ...turn, items: [{ ...turn.items[0]!, text }] }],
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>
    );
    const view = render(content('Restored text'));
    expect(
      view.container
        .querySelector('[data-ai-chat-tail]')
        ?.getAttribute('style'),
    ).toContain('--sd-duration: 0ms');
    view.rerender(content('Restored text addition'));
    expect(
      view.container
        .querySelector('[data-ai-chat-tail]')
        ?.getAttribute('style'),
    ).toContain('--sd-duration: 280ms');
  });

  it('keeps compaction outside tool groups, preserves its row, and acknowledges steering below the user', () => {
    const payloads: AgentSessionEventPayload[] = [
      { kind: 'turn.started', ordinal: 1 },
      {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'read',
        name: 'read',
        subject: null,
        count: 0,
      },
      { kind: 'context.compaction', status: 'running' },
    ];
    const base = value();
    const content = () => (
      <AgentChat.Provider
        value={{
          ...base,
          state: {
            ...base.state,
            turns: buildAgentChatView({
              timeline: foldAgentEvents(
                EMPTY_AGENT_TIMELINE,
                payloads.map(
                  (payload, index): AgentSessionEvent => ({
                    seq: index + 1,
                    turnId: 'turn',
                    sessionPath: [],
                    payload,
                    createdAt: '2026-10-29T10:00:00Z',
                  }),
                ),
              ),
              pending: [],
            }),
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>
    );
    const mounted = render(content());
    const statuses = screen.getAllByRole('status', {
      name: 'Current activity',
    });
    expect(statuses).toHaveLength(1);
    expect(statuses[0]!.textContent).toBe('Compacting conversation…');
    expect(statuses[0]!.classList.contains('agent-chat-current-label')).toBe(
      true,
    );
    expect(screen.queryByText('Thinking…')).toBeNull();
    const row = screen.getByRole('group', { name: 'Compacting conversation…' });
    expect(row.closest('details')).toBeNull();
    expect(row.querySelector('summary')).toBeNull();
    const before = screen.getByRole('group', { name: 'Reading page' });
    expect(before.querySelector('summary')).toBeNull();
    expect(
      before.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    payloads.push({
      kind: 'message.received',
      messageId: 'steer',
      text: 'Use green',
      attachmentIds: [],
    });
    mounted.rerender(content());
    const user = screen.getByText('Use green');
    expect(
      row.compareDocumentPosition(user) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      user.compareDocumentPosition(screen.getByText('Thinking…')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    payloads.push({ kind: 'context.compaction', status: 'completed' });
    mounted.rerender(content());
    expect(screen.getByRole('group', { name: 'Compacted conversation' })).toBe(
      row,
    );
    expect(row.querySelector('[role="status"]')).toBeNull();
    payloads.push({
      kind: 'tool.started',
      step: 1,
      toolCallId: 'next',
      name: 'edit',
      subject: null,
      count: 0,
    });
    mounted.rerender(content());
    expect(screen.getByRole('group', { name: 'Reading page' })).toBe(before);
    const editing = screen.getByRole('group', { name: 'Editing' });
    expect(editing.querySelector('summary')).toBeNull();
    expect(
      user.compareDocumentPosition(editing) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText('Thinking…')).toBeNull();
  });

  it.each(['running', 'completed'] as const)(
    'does not offer disclosure for an empty %s tool',
    async (status) => {
      const user = userEvent.setup();
      const item: Extract<AgentChatItemView, { kind: 'tool' }> = {
        kind: 'tool',
        key: 'guide',
        name: 'guide',
        label: 'Guidance',
        status,
        statusLabel: null,
        detail: status === 'running' ? null : ' \n\t ',
        changedIds: [],
        lookAssetRefs: [],
        photoAttribution: null,
        subagents: [],
      };
      const view = render(
        <AgentChat.Provider value={value()}>
          <AgentChat.ToolCard item={item} />
        </AgentChat.Provider>,
      );
      const row = screen.getByRole('group', { name: 'Guidance' });
      expect(row.querySelector('summary')).toBeNull();
      expect(row.querySelector('svg')).toBeNull();
      await user.click(screen.getByText('Guidance'));
      expect(view.container.querySelector('details')).toBeNull();
      view.rerender(
        <AgentChat.Provider value={value()}>
          <AgentChat.ToolCard
            item={{ ...item, detail: 'Useful tool information' }}
          />
        </AgentChat.Provider>,
      );
      const disclosure = screen.getByRole('group', { name: 'Guidance' });
      await user.click(disclosure.querySelector('summary')!);
      expect(disclosure.hasAttribute('open')).toBe(true);
      expect(screen.getByText('Useful tool information')).toBeTruthy();
      view.rerender(
        <AgentChat.Provider value={value()}>
          <AgentChat.ToolCard item={{ ...item, changedIds: ['layer-1'] }} />
        </AgentChat.Provider>,
      );
      expect(
        screen.queryByRole('button', { name: 'Select changed layers: Guidance' }),
      ).toBeNull();
    },
  );

  it.each<AgentSessionEventPayload>([
    { kind: 'turn.completed' },
    { kind: 'turn.failed', code: 'model-overloaded' },
    { kind: 'turn.cancelled' },
  ])(
    'moves steering into collapsed work history after streaming, retries and $kind',
    async (terminal) => {
      const chat = value();
      const user = userEvent.setup();
      let timeline = EMPTY_AGENT_TIMELINE;
      let seq = 0;
      const append = (...payloads: AgentSessionEventPayload[]) => {
        const events = payloads.map(
          (payload): AgentSessionEvent => ({
            seq: ++seq,
            turnId: 't1',
            sessionPath: [],
            createdAt: '2026-10-27T10:00:00.000Z',
            payload,
          }),
        );
        timeline = foldAgentEvents(timeline, events);
      };
      const renderTimeline = () => (
        <AgentChat.Provider
          value={{
            ...chat,
            state: {
              ...chat.state,
              turns: buildAgentChatView({ timeline, pending: [] }),
            },
            meta: { ...chat.meta, retryableTurnId: 't1' },
          }}
        >
          <AgentChat.Timeline />
        </AgentChat.Provider>
      );
      append(
        {
          kind: 'turn.queued',
          ordinal: 1,
          text: 'Create red text',
          attachmentIds: [],
        },
        { kind: 'turn.started', ordinal: 1 },
      );
      const view = render(renderTimeline());
      const work = screen.getByRole('group', { name: 'Agent activity' });
      const assertLiveMessage = (text: string) => {
        const message = screen.getByText(text);
        expect(
          work.compareDocumentPosition(message) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).not.toBe(0);
        expect(screen.getAllByText(text)).toHaveLength(1);
        expect(message.closest('details')).toBeNull();
      };
      expect(screen.getByText('Thinking…')).toBeTruthy();
      append({
        kind: 'message.completed',
        step: 0,
        text: 'I will create red text',
      });
      view.rerender(renderTimeline());
      expect(
        screen
          .getByText(
            (_, element) =>
              element?.tagName === 'P' &&
              element.textContent === 'I will create red text',
          )
          .closest('details'),
      ).toBeNull();
      append({
        kind: 'message.received',
        messageId: 'm1',
        text: 'Actually green',
        attachmentIds: ['reference'],
      });
      view.rerender(renderTimeline());
      assertLiveMessage('Actually green');
      expect(screen.getByText('1 attachment').parentElement).toBe(
        screen.getByText('Actually green').parentElement,
      );

      append(
        { kind: 'message.delta', step: 1, attempt: 1, delta: 'Draft response' },
        {
          kind: 'message.received',
          messageId: 'm2',
          text: 'And make it bold',
          attachmentIds: [],
        },
      );
      view.rerender(renderTimeline());
      assertLiveMessage('Actually green');
      assertLiveMessage('And make it bold');
      expect(
        screen
          .getByText('Actually green')
          .compareDocumentPosition(screen.getByText('And make it bold')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0);
      expect(work).toBe(screen.getByRole('group', { name: 'Agent activity' }));
      expect(
        screen.getByRole('status', { name: 'Current activity' }).textContent,
      ).toBe('Thinking…');
      expect(work.tagName).toBe('DIV');
      expect(work.querySelector('summary')).toBeNull();

      append(
        { kind: 'message.retracted', step: 1 },
        { kind: 'message.delta', step: 1, attempt: 2, delta: 'Green and bold' },
        { kind: 'message.completed', step: 1, text: 'Green and bold' },
        terminal,
      );
      view.rerender(renderTimeline());
      const history = screen.getByRole('group', {
        name: 'Agent activity',
      }) as HTMLDetailsElement;
      expect(history.open).toBe(false);
      for (const text of ['Actually green', 'And make it bold']) {
        expect(screen.getAllByText(text)).toHaveLength(1);
        expect(screen.getByText(text).closest('details')).toBe(history);
      }
      expect(screen.getByText('Create red text').closest('details')).toBeNull();
      expect(
        screen
          .getByText(
            (_, element) =>
              element?.tagName === 'P' &&
              element.textContent === 'I will create red text',
          )
          .closest('details'),
      ).toBe(history);
      expect(
        screen
          .getByText(
            (_, element) =>
              element?.tagName === 'P' &&
              element.textContent === 'Green and bold',
          )
          .closest('details'),
      ).toBe(terminal.kind === 'turn.failed' ? history : null);
      await user.click(history.querySelector('summary')!);
      expect(history.open).toBe(true);
      expect(within(history).getByText('Actually green')).toBeTruthy();
      expect(within(history).getByText('And make it bold')).toBeTruthy();
      expect(within(history).getByText('1 attachment').parentElement).toBe(
        within(history).getByText('Actually green').parentElement,
      );
      expect(screen.queryByText('Draft response')).toBeNull();
      expect(
        screen.getByText(
          (_, element) =>
            element?.tagName === 'P' &&
            element.textContent === 'Green and bold',
        ),
      ).toBeTruthy();
      expect(
        screen.queryByRole('status', { name: 'Current activity' }),
      ).toBeNull();
      expect(screen.getByRole('timer').textContent).toContain(
        terminal.kind === 'turn.completed' ? 'Worked' : 'Stopped',
      );
      if (terminal.kind === 'turn.failed') {
        expect(
          screen
            .getByText('And make it bold')
            .compareDocumentPosition(screen.getByRole('alert')) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).not.toBe(0);
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(actions.retryTurn).toHaveBeenCalledWith('t1');
      }
    },
  );

  it('renders live steering with the existing user bubble between assistant messages', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Original',
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      timing: null,

      outcome: null,
      items: [
        {
          kind: 'text',
          key: 'before',
          text: 'Before steering',
          streaming: false,
        },
        {
          kind: 'user-message',
          key: 'm1',
          text: 'Follow-up request',
          attachmentCount: 1,
        },
        { kind: 'text', key: 'after', text: 'After steering', streaming: true },
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const original = screen.getByText('Original');
    const followup = screen.getByText('Follow-up request');
    expect(followup.parentElement?.className).toBe(
      original.parentElement?.className,
    );
    expect(followup.closest('details')).toBeNull();
    expect(screen.getByText('1 attachment').parentElement).toBe(
      followup.parentElement,
    );
    expect(
      screen.getByText('Before steering').compareDocumentPosition(followup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      screen
        .getByText('Before steering')
        .compareDocumentPosition(
          screen.getByText(
            (_, element) =>
              element?.tagName === 'P' &&
              element.textContent === 'After steering',
          ),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it.each([false, true])(
    'places Thinking after assistant text and steering (streaming: %s)',
    (streaming) => {
      const chat = value();
      render(
        <AgentChat.Provider
          value={{
            ...chat,
            state: {
              ...chat.state,
              turns: [
                {
                  turnId: 't1',
                  userText: 'Original',
                  attachmentCount: 0,
                  pending: false,
                  phase: 'running',
                  timing: null,

                  outcome: null,
                  items: [
                    {
                      kind: 'text',
                      key: 'text',
                      text: 'Assistant response',
                      streaming,
                    },
                    {
                      kind: 'user-message',
                      key: 'followup',
                      text: 'Follow-up',
                      attachmentCount: 0,
                    },
                  ],
                },
              ],
            },
          }}
        >
          <AgentChat.Timeline />
        </AgentChat.Provider>,
      );
      const status = screen.getByRole('status', { name: 'Current activity' });
      expect(status.textContent).toBe('Thinking…');
      for (const message of ['Assistant response', 'Follow-up']) {
        const text = screen.getByText(
          (_, element) =>
            element?.tagName === 'P' && element.textContent === message,
        );
        expect(
          text.compareDocumentPosition(status) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).not.toBe(0);
      }
      expect(status.closest('details')).toBeNull();
    },
  );

  it('keeps grouped and single tools separate between messages and advances only the current status', async () => {
    const user = userEvent.setup();
    const chat = value();
    const tool = (
      key: string,
      label: string,
      status: 'running' | 'completed',
    ) => ({
      kind: 'tool' as const,
      key,
      name: 'read',
      label,
      statusLabel: null,
      status,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      photoAttribution: null,
      subagents: [],
    });
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Build it',
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      timing: null,

      outcome: null,
      items: [
        {
          kind: 'text',
          key: 'intro',
          text: 'First commentary',
          streaming: false,
        },
        tool('a', 'Reading first page', 'completed'),
        tool('b', 'Reading second page', 'completed'),
        {
          kind: 'text',
          key: 'next',
          text: 'Next commentary',
          streaming: false,
        },
        tool('c', 'Editing third page', 'running'),
      ],
    };
    const show = (next: typeof turn) => (
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [next] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>
    );
    const view = render(show(turn));
    const groups = [
      screen.getByRole('group', { name: 'Reading page' }),
      screen.getByRole('group', { name: 'Editing third page' }),
    ];
    expect(groups[0]!.querySelector('summary')?.textContent).toBe(
      'Reading page',
    );
    const before = screen.getByText('First commentary');
    const after = screen.getByText('Next commentary');
    expect(
      before.compareDocumentPosition(groups[0]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      groups[0]!.compareDocumentPosition(after) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      after.compareDocumentPosition(groups[1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      within(groups[1]!).getByRole('status', { name: 'Current activity' })
        .textContent,
    ).toContain('Editing third page');
    await user.click(groups[0]!.querySelector('summary')!);
    expect((groups[0] as HTMLDetailsElement).open).toBe(true);
    expect(within(groups[0]!).getByText('Reading first page')).toBeTruthy();
    view.rerender(
      show({
        ...turn,
        items: [
          ...turn.items,
          { kind: 'text', key: 'last', text: 'Live answer', streaming: true },
        ],
      }),
    );
    expect(screen.getByRole('group', { name: 'Reading page' })).toBe(groups[0]);
    expect((groups[0] as HTMLDetailsElement).open).toBe(true);
    const current = screen.getByRole('status', { name: 'Current activity' });
    const lastText = screen.getByText(
      (_, element) =>
        element?.tagName === 'P' && element.textContent === 'Live answer',
    );
    expect(
      lastText.compareDocumentPosition(current) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it('uses one send action for a running draft and restores stop when the draft clears', async () => {
    const user = userEvent.setup();
    const chat = value();
    const state = {
      ...chat.state,
      running: true,
      selectedModelId: 'model',
      draft: 'Follow-up request',
    };
    const view = render(
      <AgentChat.Provider value={{ ...chat, state }}>
        <AgentChat.Composer />
      </AgentChat.Provider>,
    );
    const composerActions = screen.getByRole('group', {
      name: 'Composer actions',
    });
    const primary = within(composerActions).getByRole('button', {
      name: 'Send',
    });
    expect(within(composerActions).getAllByRole('button')).toEqual([primary]);
    expect(
      screen.queryByRole('button', { name: 'Stop generation' }),
    ).toBeNull();
    const prompt = screen.getByRole('textbox', { name: 'Ask AI' });
    await user.click(prompt);
    await user.keyboard('{Enter}');
    expect(actions.send).toHaveBeenCalledWith('Follow-up request');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(actions.send).toHaveBeenCalledTimes(2);
    view.rerender(
      <AgentChat.Provider
        value={{ ...chat, state: { ...state, sending: true } }}
      >
        <AgentChat.Composer />
      </AgentChat.Provider>,
    );
    expect(
      (screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(within(composerActions).getAllByRole('button')).toEqual([primary]);
    expect(
      screen.queryByRole('button', { name: 'Stop generation' }),
    ).toBeNull();
    view.rerender(
      <AgentChat.Provider
        value={{ ...chat, state: { ...state, sending: true, draft: '' } }}
      >
        <AgentChat.Composer />
      </AgentChat.Provider>,
    );
    expect(within(composerActions).getAllByRole('button')).toEqual([primary]);
    await user.click(screen.getByRole('button', { name: 'Stop generation' }));
    expect(actions.stop).toHaveBeenCalledOnce();
  });

  it.each(['button', 'Enter'] as const)(
    'sends a draft after Stop via %s',
    async (via) => {
      const user = userEvent.setup();
      const chat = value();
      let acceptSend!: () => void;
      const sendAccepted = new Promise<void>((resolve) => {
        acceptSend = resolve;
      });
      const resume = vi.fn();
      const send = vi.fn(async (_text: string) => sendAccepted);
      function Conversation() {
        const [paused, setPaused] = useState(false);
        const [sending, setSending] = useState(false);
        const [draft, setDraft] = useState('');
        const state = {
          ...chat.state,
          running: !paused,
          paused,
          sending,
          draft,
          selectedModelId: 'model',
        };
        const chatActions = {
          ...chat.actions,
          setDraft,
          stop: () => setPaused(true),
          resume,
          send: async (text: string) => {
            setSending(true);
            await send(text);
            setSending(false);
            setPaused(false);
            setDraft('');
            return true;
          },
        };
        return (
          <AgentChat.Provider value={{ ...chat, state, actions: chatActions }}>
            <AgentChat.Composer />
          </AgentChat.Provider>
        );
      }
      render(<Conversation />);

      const primary = screen.getByRole('button', { name: 'Stop generation' });
      await user.click(primary);
      expect(screen.getByRole('button', { name: 'Resume generation' })).toBe(
        primary,
      );
      expect(primary.querySelector('path[fill="currentColor"]')).not.toBeNull();

      const prompt = screen.getByRole('textbox', { name: 'Ask AI' });
      await user.type(prompt, 'Follow-up request');
      expect(screen.getByRole('button', { name: 'Send' })).toBe(primary);
      if (via === 'Enter') await user.keyboard('{Enter}');
      else await user.click(primary);
      expect(send).toHaveBeenCalledExactlyOnceWith('Follow-up request');
      expect(resume).not.toHaveBeenCalled();
      expect(primary).toHaveProperty('disabled', true);
      await act(async () => acceptSend());
      expect(prompt.textContent).toBe('');
    },
  );

  it('shows stopped time and keeps paused history visible without a live indicator', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 'paused-turn',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: false,
      phase: 'paused',
      timing: { startedAtMs: 1_000, endedAtMs: 7_000 },
      outcome: null,
      items: [
        {
          kind: 'text',
          key: 'partial',
          text: 'Partial answer.',
          streaming: false,
        },
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );

    expect(screen.getByRole('timer').textContent).toContain('Stopped after 6s');
    expect(screen.getByText('Partial answer.').closest('details')).toBeNull();
    expect(
      screen.queryByRole('status', { name: 'Current activity' }),
    ).toBeNull();
  });

  it('keeps main messages outside the dotted activity history and shows only the latest live action', () => {
    const chat = value();
    const reading = {
      kind: 'tool' as const,
      key: 'read',
      name: 'read',
      label: 'Reading page',
      statusLabel: null,
      status: 'completed' as const,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      photoAttribution: null,
      subagents: [],
    };
    const editing = {
      ...reading,
      key: 'edit',
      name: 'edit',
      label: 'Editing: Hero',
      statusLabel: null,
      status: 'running' as const,
    };
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      timing: null,

      outcome: null,
      items: [
        reading,
        {
          kind: 'text',
          key: 'text',
          text: 'I will make the hierarchy clearer.',
          streaming: false,
        },
        editing,
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const message = screen.getByText('I will make the hierarchy clearer.');
    expect(message.closest('details')).toBeNull();
    expect(message.closest('.agent-chat-rail')).toBeNull();
    const status = screen.getByRole('status', { name: 'Current activity' });
    expect(status.textContent).toBe('Editing: Hero');
    expect(status.querySelector('.activity-dot')).toBeNull();
    expect(
      status.matches('.agent-chat-current-label') ||
        status.querySelector('.agent-chat-current-label'),
    ).toBeTruthy();
    const history = screen.getByRole('group', {
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(history.tagName).toBe('DIV');
    expect(
      history.compareDocumentPosition(message) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      message.compareDocumentPosition(status) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    const readingRow = within(history).getByRole('group', {
      name: 'Reading page',
    });
    expect(readingRow.querySelector('summary')).toBeNull();
    expect(history.querySelector('.activity-dot')).toBeNull();
  });

  it('moves replaced work into history and removes the live status on completion', async () => {
    const user = userEvent.setup();
    const chat = value();
    const base: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Build a card',
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      timing: null,

      outcome: null,
      items: [],
    };
    const renderTurn = (turn: typeof base) => (
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>
    );
    const view = render(renderTurn(base));
    expect(
      screen.getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Thinking…');
    const tool = {
      kind: 'tool' as const,
      key: 'edit',
      name: 'edit',
      label: 'Editing: Card',
      statusLabel: null,
      status: 'running' as const,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      photoAttribution: null,
      subagents: [],
    };
    view.rerender(renderTurn({ ...base, items: [tool] }));
    expect(
      screen.getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Editing: Card');
    view.rerender(
      renderTurn({
        ...base,
        phase: 'completed',
        items: [
          { ...tool, status: 'completed', statusLabel: null },
          {
            kind: 'text',
            key: 'answer',
            text: 'The card is ready.',
            streaming: false,
          },
        ],
      }),
    );
    expect(
      screen.queryByRole('status', { name: 'Current activity' }),
    ).toBeNull();
    expect(
      screen
        .getByText(
          (_, element) =>
            element?.tagName === 'P' &&
            element.textContent === 'The card is ready.',
        )
        .closest('details'),
    ).toBeNull();
    const history = screen.getByRole('group', {
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(history.open).toBe(false);
    await user.click(within(history).getByText('Worked', { exact: true }));
    expect(
      history.compareDocumentPosition(
        screen.getByText(
          (_, element) =>
            element?.tagName === 'P' &&
            element.textContent === 'The card is ready.',
        ),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      within(history).getByRole('group', { name: 'Editing: Card' }),
    ).toBeTruthy();
  });
  it.each(['completed', 'running'] as const)(
    'hides automatic lint results in a %s turn, including expanded history',
    async (phase) => {
      const user = userEvent.setup();
      const chat = value();
      const payloads: AgentSessionEventPayload[] = [
        {
          kind: 'turn.queued',
          ordinal: 1,
          text: 'Create a hero',
          attachmentIds: [],
        },
        { kind: 'turn.started', ordinal: 1 },
        {
          kind: 'tool.started',
          step: 1,
          toolCallId: 'edit',
          name: 'edit',
          subject: 'Hero',
          count: 1,
        },
        {
          kind: 'tool.completed',
          toolCallId: 'edit',
          name: 'edit',
          subject: 'Hero',
          count: 1,
          changedIds: ['hero'],
          lint: { errorCount: 2, warningCount: 1 },
        },
        { kind: 'review.lint', round: 1, errorCount: 2, warningCount: 1 },
        { kind: 'notice', code: 'lint-unavailable', severity: 'warning' },
        {
          kind: 'message.completed',
          step: 2,
          text: 'I am adjusting the hero.',
        },
        ...(phase === 'completed' ? [{ kind: 'turn.completed' as const }] : []),
      ];
      const timeline = foldAgentEvents(
        EMPTY_AGENT_TIMELINE,
        payloads.map((payload, index) => ({
          seq: index + 1,
          turnId: 't1',
          sessionPath: [],
          createdAt: '2026-10-28T10:00:00Z',
          payload,
        })),
      );
      render(
        <AgentChat.Provider
          value={{
            ...chat,
            state: {
              ...chat.state,
              turns: buildAgentChatView({ timeline, pending: [] }),
            },
          }}
        >
          <AgentChat.Timeline />
        </AgentChat.Provider>,
      );
      const activity = screen.getByRole('group', {
        name: 'Agent activity',
      }) as HTMLDetailsElement;
      if (phase === 'completed')
        await user.click(within(activity).getByText('Worked for'));
      const tool = within(activity).getByRole('group', { name: 'Editing' });
      await user.click(within(tool).getByText('Editing', { exact: true }));
      expect(
        screen.queryByText(/Lint:|Check:|Design score:|lint check/i),
      ).toBeNull();
      expect(
        screen.queryByRole('region', { name: 'Design review' }),
      ).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('I am adjusting the hero.')).toBeTruthy();
    },
  );
  it('opens an empty conversation on the composer alone', () => {
    render(
      <AgentChat.Provider value={value()}>
        <AgentChat.Timeline />
        <AgentChat.Composer />
      </AgentChat.Provider>,
    );
    expect(screen.queryByRole('heading')).toBeNull();
    expect(
      screen.getByRole('log', { name: 'Agent conversation' }).children,
    ).toHaveLength(0);
    const prompt = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(prompt.getAttribute('aria-placeholder')).toBe(
      'What do you want to create?',
    );
    expect(document.activeElement).toBe(prompt);
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
    expect(actions.send).not.toHaveBeenCalled();
  });

  it('tells the user a reopened conversation is still loading', () => {
    const chat = value();
    const view = render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, loading: true } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const log = screen.getByRole('log', { name: 'Agent conversation' });
    expect(within(log).getByRole('status').textContent).toBe(
      'Loading conversation…',
    );
    view.rerender(
      <AgentChat.Provider value={chat}>
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.queryByText('Loading conversation…')).toBeNull();
  });

  it('describes composer failures at the prompt field', () => {
    const chat = value();
    render(
      <AgentChat.Provider
        value={{
          ...chat,
          state: {
            ...chat.state,
            notices: [
              {
                id: 'submission:failed',
                severity: 'error',
                message: 'Could not send the message.',
              },
            ],
          },
        }}
      >
        <AgentChat.Composer />
      </AgentChat.Provider>,
    );
    const field = screen.getByRole('textbox', { name: 'Ask AI' });
    const description = field.getAttribute('aria-describedby');
    expect(description).toBeTruthy();
    expect(document.getElementById(description!)?.textContent).toContain(
      'Could not send the message.',
    );
  });

  it('shows a live run timer and freezes its duration when the turn completes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T10:00:03.000Z'));
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      outcome: null,

      items: [],
      timing: {
        startedAtMs: Date.parse('2026-10-01T10:00:03.000Z'),
        endedAtMs: null,
      },
    };
    const view = render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.getByRole('timer').textContent).toContain('Working for 0s');
    act(() => vi.advanceTimersByTime(65_000));
    expect(screen.getByRole('timer').textContent).toContain(
      'Working for 1m 5s',
    );
    const done = {
      ...turn,
      phase: 'completed' as const,
      timing: {
        startedAtMs: Date.parse('2026-10-01T10:00:03.000Z'),
        endedAtMs: Date.parse('2026-10-01T10:01:08.000Z'),
      },
    };
    view.rerender(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [done] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.getByRole('timer').textContent).toContain('Worked for 1m 5s');
    expect(screen.getByRole('timer').closest('details')).toBeNull();
    act(() => vi.advanceTimersByTime(15_000));
    expect(screen.getByRole('timer').textContent).toContain('Worked for 1m 5s');
  });
  it('shows queue progress and the final elapsed time for a stopped run', () => {
    const chat = value();
    const queued: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: true,
      phase: 'queued',
      timing: null,
      outcome: null,

      items: [],
    };
    const view = render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [queued] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.getByRole('status').textContent).toContain('Starting…');
    view.rerender(
      <AgentChat.Provider
        value={{
          ...chat,
          state: { ...chat.state, turns: [{ ...queued, pending: false }] },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.getByRole('status').textContent).toContain('Queued');
    const failed = {
      ...queued,
      pending: false,
      phase: 'failed' as const,
      timing: {
        startedAtMs: Date.parse('2026-10-01T10:00:03.000Z'),
        endedAtMs: Date.parse('2026-10-01T10:00:08.000Z'),
      },
    };
    view.rerender(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [failed] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.getByRole('timer').textContent).toContain('Stopped after 5s');
    expect(screen.getByRole('timer').closest('details')).toBeNull();
  });

  it('shows the stopped time and partial response inline after switching models', () => {
    const chat = value();
    const log: [string, AgentSessionEventPayload][] = [
      [
        'previous',
        {
          kind: 'turn.queued',
          ordinal: 1,
          text: 'Original request',
          attachmentIds: [],
        },
      ],
      ['previous', { kind: 'turn.started', ordinal: 1 }],
      [
        'previous',
        {
          kind: 'message.delta',
          step: 0,
          attempt: 1,
          delta: 'Partial response',
        },
      ],
      ['previous', { kind: 'turn.paused' }],
      ['previous', { kind: 'turn.cancelled' }],
      [
        'next',
        {
          kind: 'turn.queued',
          ordinal: 2,
          text: 'Continue with the new model',
          attachmentIds: [],
        },
      ],
      ['next', { kind: 'turn.started', ordinal: 2 }],
      ['next', { kind: 'turn.cancelled' }],
    ];
    const timeline = foldAgentEvents(
      EMPTY_AGENT_TIMELINE,
      log.map(([turnId, payload], index) => ({
        seq: index + 1,
        turnId,
        sessionPath: [],
        createdAt: new Date(Date.UTC(2026, 10, 13, 13, 0, index)).toISOString(),
        payload,
      })),
    );
    const turns = buildAgentChatView({ timeline, pending: [] });
    const { container } = render(
      <AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns } }}>
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const previous = within(
      container.querySelector('[data-agent-turn="previous"]')!,
    );
    expect(previous.getByText('Original request')).toBeTruthy();
    expect(
      previous.getByText('Partial response').closest('details'),
    ).toBeNull();
    expect(previous.queryByText(/The agent was stopped/)).toBeNull();
    expect(previous.getByRole('timer').textContent).toContain(
      'Stopped after 2s',
    );

    const next = within(container.querySelector('[data-agent-turn="next"]')!);
    expect(next.queryByText(/The agent was stopped/)).toBeNull();
    expect(next.getByRole('timer').textContent).toContain('Stopped after 1s');
    expect(
      next
        .queryByRole('group', { name: 'Agent activity' })
        ?.querySelector('details'),
    ).toBeNull();
  });

  it.each([
    ['read', 'Reading page', 'edit', 'Editing'],
    [
      'native:claude:Read',
      'Reading file',
      'native:claude:Bash',
      'Running command',
    ],
    [
      'native:codex:exec_command',
      'Running command',
      'native:codex:web_search',
      'Searching web',
    ],
  ])(
    'shows %s at start and previews the next tool after the hold without a Done suffix',
    async (first, firstLabel, second, secondLabel) => {
      vi.useFakeTimers();
      const chat = value();
      const user = userEvent.setup();
      let timeline = EMPTY_AGENT_TIMELINE;
      let seq = 0;
      const append = (...payloads: AgentSessionEventPayload[]) => {
        timeline = foldAgentEvents(
          timeline,
          payloads.map((payload) => ({
            seq: ++seq,
            turnId: 'sequential-tools',
            sessionPath: [],
            createdAt: '2026-10-27T10:00:00.000Z',
            payload,
          })),
        );
      };
      const content = () => (
        <AgentChat.Provider
          value={{
            ...chat,
            state: {
              ...chat.state,
              turns: buildAgentChatView({ timeline, pending: [] }),
            },
          }}
        >
          <AgentChat.Timeline />
        </AgentChat.Provider>
      );
      append(
        { kind: 'turn.started', ordinal: 1 },
        {
          kind: 'tool.started',
          step: 0,
          toolCallId: 'first',
          name: first,
          subject: null,
          count: 0,
        },
      );
      const view = render(content());
      const firstRow = screen.getByRole('group', { name: firstLabel });
      expect(firstRow.querySelector('summary')).toBeNull();
      expect(
        screen.getByRole('status', { name: 'Current activity' }).textContent,
      ).toBe(`${firstLabel}`);
      append({
        kind: 'tool.completed',
        toolCallId: 'first',
        name: first,
        subject: null,
        count: 0,
        changedIds: [],
        lint: null,
      });
      view.rerender(content());
      expect(
        screen
          .getByRole('group', {
            name: firstLabel === 'Running command' ? 'Ran command' : firstLabel,
          })
          .querySelector('summary'),
      ).toBeNull();
      append({
        kind: 'tool.started',
        step: 0,
        toolCallId: 'second',
        name: second,
        subject: null,
        count: 0,
      });
      view.rerender(content());
      expect(
        screen
          .getByRole('group', { name: 'Work between messages' })
          .querySelector('summary'),
      ).toBeTruthy();
      act(() => vi.advanceTimersByTime(2_000));
      expect(
        screen.getAllByRole('status', { name: 'Current activity' }),
      ).toHaveLength(1);
      expect(
        screen.getByRole('status', { name: 'Current activity' }).textContent,
      ).toBe(
        second === 'native:codex:web_search' ? 'Thinking…' : `${secondLabel}`,
      );
      expect(screen.queryByText('Thinking…') !== null).toBe(
        second === 'native:codex:web_search',
      );
      append(
        {
          kind: 'tool.completed',
          toolCallId: 'second',
          name: second,
          subject: null,
          count: 0,
          changedIds: [],
          lint: null,
        },
        { kind: 'turn.completed' },
      );
      view.rerender(content());
      const work = screen.getByRole('group', { name: 'Agent activity' });
      vi.useRealTimers();
      await user.click(work.querySelector('summary')!);
      const finished = within(work).getByRole('group', {
        name: 'Work between messages',
      });
      await user.click(finished.querySelector('summary')!);
      expect(
        within(finished).getByRole('group', {
          name: firstLabel === 'Running command' ? 'Ran command' : firstLabel,
        }),
      ).toBeTruthy();
      expect(
        within(finished).getByRole('group', {
          name: secondLabel === 'Running command' ? 'Ran command' : secondLabel,
        }),
      ).toBeTruthy();
      expect(finished.textContent).not.toContain('Done');
      expect(
        screen.queryByRole('status', { name: 'Current activity' }),
      ).toBeNull();
    },
  );
  it.each([true, false])(
    'holds a live tool label for two seconds and skips finished intermediate tools (another tool running: %s)',
    (anotherToolRunning) => {
      vi.useFakeTimers();
      const chat = value();
      const tool = (
        name: string,
        label: string,
        status: 'running' | 'completed',
      ): AgentChatItemView => ({
        kind: 'tool',
        key: name,
        name,
        label,
        status,
        statusLabel: null,
        detail: null,
        changedIds: [],
        lookAssetRefs: [],
        photoAttribution: null,
        subagents: [],
      });
      const read = tool('read', 'Reading page', 'running');
      const command = tool('native:claude:Bash', 'Running command', 'running');
      const edit = tool('edit', 'Editing', 'running');
      const completed = (item: typeof read) =>
        ({ ...item, status: 'completed' }) as const;
      const content = (
        items: readonly AgentChatItemView[],
        phase: 'running' | 'completed' = 'running',
      ) => (
        <AgentChat.Provider value={chat}>
          <AgentChat.Turn
            turn={{
              turnId: 'rapid-tools',
              userText: null,
              attachmentCount: 0,
              pending: false,
              phase,
              timing: null,
              outcome: null,
              items,
              activity: {
                entries: [],
                current: { kind: 'item', key: items.at(-1)!.key },
              },
            }}
          />
        </AgentChat.Provider>
      );
      const currentLabel = () =>
        screen.getByRole('status', { name: 'Current activity' }).textContent;
      const view = render(content([read]));
      expect(currentLabel()).toBe('Reading page');
      act(() => vi.advanceTimersByTime(50));
      view.rerender(content([completed(read), command]));
      expect(currentLabel()).toBe('Reading page');
      act(() => vi.advanceTimersByTime(50));
      const finished = [completed(read), completed(command)];
      view.rerender(
        content(anotherToolRunning ? [...finished, edit] : finished),
      );
      act(() => vi.advanceTimersByTime(1_899));
      expect(currentLabel()).toBe('Reading page');
      act(() => vi.advanceTimersByTime(1));
      expect(currentLabel()).toBe(anotherToolRunning ? 'Editing' : 'Thinking…');
      view.rerender(
        content(
          [completed(read), completed(command), completed(edit)],
          'completed',
        ),
      );
      expect(
        screen.queryByRole('status', { name: 'Current activity' }),
      ).toBeNull();
    },
  );

  it('uses the current native tool in the existing work group and freezes finished tool text', () => {
    vi.useFakeTimers();
    const chat = value();
    let timeline = EMPTY_AGENT_TIMELINE;
    let seq = 0;
    const append = (...payloads: AgentSessionEventPayload[]) => {
      timeline = foldAgentEvents(
        timeline,
        payloads.map((payload) => ({
          seq: ++seq,
          turnId: 'native-turn',
          sessionPath: [],
          createdAt: '2026-10-27T10:00:00.000Z',
          payload,
        })),
      );
    };
    const content = () => (
      <AgentChat.Provider
        value={{
          ...chat,
          state: {
            ...chat.state,
            turns: buildAgentChatView({ timeline, pending: [] }),
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>
    );
    append({ kind: 'turn.started', ordinal: 1 });
    const view = render(content());
    expect(screen.getByRole('status').textContent).toBe('Thinking…');
    append(
      {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'command',
        name: 'native:claude:Bash',
        subject: null,
        count: 0,
      },
      {
        kind: 'tool.started',
        step: 0,
        toolCallId: 'patch',
        name: 'native:codex:apply_patch',
        subject: null,
        count: 0,
      },
    );
    view.rerender(content());
    expect(screen.queryByText('Thinking…')).toBeNull();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toBe('Editing files');
    const group = screen.getByRole('group', { name: 'Work between messages' });
    fireEvent.click(group.querySelector('summary')!);
    act(() => vi.advanceTimersByTime(0));
    const card = (name: string) => within(group).getByRole('group', { name });
    expect(
      card('Running command').querySelector('.agent-chat-current-label'),
    ).toBeNull();
    expect(
      card('Editing files').querySelector('.agent-chat-current-label')
        ?.textContent,
    ).toBe('Editing files');
    append({
      kind: 'tool.completed',
      toolCallId: 'patch',
      name: 'native:codex:apply_patch',
      subject: null,
      count: 0,
      changedIds: [],
      lint: null,
    });
    view.rerender(content());
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByRole('status').textContent).toBe('Running command');
    expect(
      card('Editing files').querySelector('.agent-chat-current-label'),
    ).toBeNull();
    expect(
      card('Running command').querySelector('.agent-chat-current-label')
        ?.textContent,
    ).toBe('Running command');
    append({
      kind: 'tool.failed',
      toolCallId: 'command',
      name: 'native:claude:Bash',
      code: 'unavailable',
    });
    view.rerender(content());
    act(() => vi.advanceTimersByTime(2_000));
    expect(screen.getByRole('status').textContent).toBe('Thinking…');
    expect(screen.queryByRole('group', { name: 'Running command' })).toBeNull();
    expect(screen.queryByText('Failed')).toBeNull();
    append({ kind: 'turn.completed' });
    view.rerender(content());
    expect(screen.queryByRole('status')).toBeNull();
    expect(document.querySelector('.agent-chat-current-label')).toBeNull();
  });

  it('lets the user toggle tool history while live work stays expanded until completion', async () => {
    vi.useFakeTimers();
    const user = userEvent.setup();
    const chat = value();
    const tool = {
      kind: 'tool' as const,
      key: 'tool:read',
      name: 'read',
      label: 'Reading page',
      statusLabel: null,
      status: 'running' as const,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      photoAttribution: null,
      subagents: [],
    };
    const previousTool = {
      ...tool,
      key: 'tool:guide',
      name: 'guide',
      label: 'Guidance',
      status: 'completed' as const,
    };
    const running: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      timing: null,
      outcome: null,

      items: [previousTool, tool],
      activity: {
        entries: [
          { kind: 'status', key: 'thinking:1', status: 'thinking' },
          { kind: 'item', key: tool.key },
        ],
        current: { kind: 'item', key: tool.key },
      },
    };
    const view = render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [running] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const activity = screen.getByRole('group', {
      name: 'Work between messages',
    }) as HTMLDetailsElement;
    expect(activity.open).toBe(false);
    expect(
      activity.querySelector('summary')?.getAttribute('aria-label'),
    ).toBeNull();
    expect(
      screen.getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Reading page');
    fireEvent.click(activity.querySelector('summary')!);
    act(() => vi.advanceTimersByTime(0));
    expect(activity.open).toBe(true);
    expect(screen.queryByText('Thinking', { exact: true })).toBeNull();
    const activeTool = within(activity).getByRole('group', {
      name: 'Reading page',
    });
    expect(activeTool.textContent).toBe('Reading page');
    expect(activeTool.querySelector('summary')).toBeNull();
    expect(
      activeTool.querySelector('.agent-chat-current-label')?.textContent,
    ).toBe('Reading page');
    expect(activeTool.className).toContain('text-title');
    expect(activeTool.className).toContain('text-app-label-muted');
    const doneTool = {
      ...tool,
      statusLabel: null,
      status: 'completed' as const,
    };
    const writing: typeof running = {
      ...running,
      items: [
        previousTool,
        doneTool,
        {
          kind: 'text',
          key: 'text:1',
          text: 'I am building it.',
          streaming: true,
        },
      ],
      activity: {
        entries: [
          ...running.activity!.entries,
          { kind: 'status', key: 'writing:1', status: 'writing' },
        ],
        current: { kind: 'status', key: 'writing:1', status: 'writing' },
      },
    };
    view.rerender(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [writing] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(activity.open).toBe(true);

    act(() => vi.advanceTimersByTime(2_000));
    expect(
      screen.getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Thinking…');
    expect(
      within(activity).getByRole('group', { name: 'Reading page' }),
    ).toBeTruthy();
    const message = screen.getByText(
      (_, element) =>
        element?.tagName === 'P' && element.textContent === 'I am building it.',
    );
    expect(message.closest('details')).toBeNull();
    expect(message.parentElement?.querySelector('.activity-dot')).toBeNull();
    vi.useRealTimers();
    await user.click(activity.querySelector('summary')!);
    expect(activity.open).toBe(false);
    expect(
      screen.getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Thinking…');
    const completed = {
      ...writing,
      phase: 'completed' as const,
      items: writing.items.map((item) =>
        item.kind === 'text' ? { ...item, streaming: false } : item,
      ),
    };
    view.rerender(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [completed] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const finishedWork = screen.getByRole('group', {
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(finishedWork.open).toBe(false);
    expect(
      screen.queryByRole('status', { name: 'Current activity' }),
    ).toBeNull();
    await user.click(finishedWork.querySelector('summary')!);
    expect(finishedWork.open).toBe(true);
    const finishedTools = within(finishedWork).getByRole('group', {
      name: 'Work between messages',
    });
    await user.click(finishedTools.querySelector('summary')!);
    const done = within(finishedTools).getByRole('group', {
      name: 'Reading page',
    });
    expect(done.textContent).toBe('Reading page');
    expect(done.querySelector('summary')).toBeNull();
    expect(finishedWork.querySelector('.agent-chat-current-label')).toBeNull();
    expect(
      within(finishedWork).queryByText('Writing', { exact: true }),
    ).toBeNull();
    expect(within(activity).queryByText('Completed')).toBeNull();
  });
  it('keeps a short conversation at the top without dots or a completion marker on main messages', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Create a landing page',
      attachmentCount: 2,
      pending: false,
      phase: 'completed',
      timing: null,
      outcome: null,

      items: [
        {
          kind: 'text',
          key: 'text:1',
          text: 'The page is ready.',
          streaming: false,
        },
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const log = screen.getByRole('log', { name: 'Agent conversation' });
    expect(log.className).not.toContain('flex-col-reverse');
    expect(log.querySelector('.activity-dot')).toBeNull();
    expect(
      within(log).getByText('The page is ready.').closest('details'),
    ).toBeNull();
    expect(within(log).getByText('Worked', { exact: true })).toBeTruthy();
    expect(within(log).getByText('2 attachments')).toBeTruthy();
    expect(
      within(log).queryByRole('status', { name: 'Response complete' }),
    ).toBeNull();
    expect(log.querySelector('[data-agent-turn="t1"]')).not.toBeNull();
  });
  it('nests child cards in their spawn tool and opens the selected frame', async () => {
    const user = userEvent.setup();
    const chat = value();
    const child = {
      kind: 'child' as const,
      key: 'child:c1',
      label: 'Calm',
      statusLabel: 'Done',
      status: 'completed' as const,
      done: true,
      childSessionId: 'c1',
      frameId: 'variant-calm',
      brief: 'Calm layout',

      items: [
        {
          kind: 'text' as const,
          key: 'text:c1',
          text: 'Completed.',
          streaming: false,
        },
      ],
    };
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: null,
      attachmentCount: 0,
      pending: false,
      phase: 'completed',
      timing: null,

      outcome: null,
      items: [
        {
          kind: 'tool',
          key: 'spawn',
          name: 'spawn_agents',
          label: 'Subagents',
          statusLabel: null,
          status: 'completed',
          detail: null,
          changedIds: [],
          lookAssetRefs: [],
          photoAttribution: null,
          subagents: [child],
        },
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const activity = screen.getByRole('group', {
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(activity.open).toBe(false);
    await user.click(within(activity).getByText('Worked', { exact: true }));
    const list = screen.getByRole('list', { name: 'Subagents' });
    const card = within(list).getByRole('group', { name: 'Calm (Done)' });
    expect(card.textContent).toContain('Calm layout');
    expect(card.textContent).not.toContain('Score:');
    expect(card.querySelector('summary')?.textContent).toContain('Calm (Done)');
    await user.click(within(card).getByText('Calm (Done)', { exact: true }));
    await user.click(
      within(card).getByRole('button', { name: 'Zoom to frame: Calm' }),
    );
    expect(actions.zoomToFrame).toHaveBeenCalledWith('variant-calm');
  });
  it.each(['nested tool error', 'failed child without details'] as const)(
    'keeps a %s inside collapsed subagent history',
    async (scenario) => {
      const user = userEvent.setup();
      const chat = value();
      const childItems: AgentChatContextValue['state']['turns'][number]['items'] =
        scenario === 'nested tool error'
          ? [
              {
                kind: 'tool',
                key: 'child:edit',
                name: 'edit',
                label: 'Editing: Hero',
                statusLabel: 'Failed',
                status: 'failed',
                detail: 'Could not update the hero.',
                detailSeverity: 'error',
                changedIds: [],
                lookAssetRefs: [],
                photoAttribution: null,
                subagents: [],
              },
            ]
          : [];
      const turn: AgentChatContextValue['state']['turns'][number] = {
        turnId: 't1',
        userText: 'Make a hero',
        attachmentCount: 0,
        pending: false,
        phase: 'completed',
        timing: null,
        outcome: null,

        items: [
          {
            kind: 'tool',
            key: 'spawn',
            name: 'spawn_agents',
            label: 'Subagents',
            statusLabel: null,
            status: 'completed',
            detail: null,
            changedIds: [],
            lookAssetRefs: [],
            photoAttribution: null,
            subagents: [
              {
                kind: 'child',
                key: 'child:c1',
                label: 'Calm',
                statusLabel: 'Failed',
                status: 'failed' as const,
                done: true,
                childSessionId: 'c1',
                frameId: null,
                brief: 'Build a calm hero',

                items: childItems,
              },
            ],
          },
        ],
      };
      render(
        <AgentChat.Provider
          value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
        >
          <AgentChat.Timeline />
        </AgentChat.Provider>,
      );
      const history = screen.getByRole('group', {
        name: 'Agent activity',
      }) as HTMLDetailsElement;
      expect(history.open).toBe(false);
      expect(
        screen
          .queryAllByRole('alert')
          .filter((notice) => notice.closest('details') === null),
      ).toHaveLength(0);
      expect(
        screen.queryByRole('button', { name: 'View activity' }),
      ).toBeNull();
      await user.click(within(history).getByText('Worked', { exact: true }));
      expect(
        within(history).getByRole('group', { name: 'Calm (Failed)' }),
      ).toBeTruthy();
    },
  );
  it('shows an attached link as a chip without offering to attach another', async () => {
    const user = userEvent.setup();
    const chat = value();
    const link = {
      id: 'link-1',
      name: 'stripe.com/pricing',
      kind: 'link' as const,
      url: 'https://stripe.com/pricing',
    };
    render(
      <AgentChat.Provider
        value={{
          ...chat,
          state: {
            ...chat.state,
            selectedModelId: 'crystal:test',
            attachments: [link],
          },
        }}
      >
        <AgentChat.Composer />
      </AgentChat.Provider>,
    );
    const attachment = screen.getByRole('button', {
      name: 'Preview stripe.com/pricing',
    });
    expect(within(attachment).getByText('#1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Attach link' })).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Remove stripe.com/pricing' }),
    );
    expect(actions.removeAttachment).toHaveBeenCalledWith('link-1');
  });
  it('links Pexels without detached placement credits', () => {
    const chat = value();
    const photo = {
      credit: 'Photo by Ana Example on Pexels',
      pageUrl: 'https://www.pexels.com/photo/1/',
    };
    const base = {
      kind: 'tool' as const,
      key: 'photo',
      name: 'place_image',
      photoAttribution: photo,
      label: 'Photo: Sunlit studio',
      statusLabel: null,
      status: 'completed' as const,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      subagents: [],
    };
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: null,
      attachmentCount: 0,
      pending: false,
      phase: 'completed',
      timing: null,
      outcome: null,

      items: [
        base,
        {
          ...base,
          key: 'search',
          name: 'search_images',
          photoAttribution: null,
          label: 'Searched images on Pexels',
        },
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(
      screen.queryByRole('link', {
        name: `by ${photo.credit.replace(/^Photo by /, '').replace(/ on Pexels$/, '')}`,
      }),
    ).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Pexels' }).getAttribute('href'),
    ).toBe('https://www.pexels.com/');
  });

  it('opens Pexels externally without toggling search and keeps credits inside search', async () => {
    const browser = installEmbeddedBrowserFixture();
    onTestFinished(browser.restore);
    const user = userEvent.setup();
    const chat = value();
    const photo = {
      credit: 'Photo by Ana Search on Pexels',
      pageUrl: 'https://www.pexels.com/photo/2/',
    };
    const search = {
      kind: 'tool' as const,
      key: 'search',
      name: 'search_images',
      label: 'Searched images on Pexels',
      statusLabel: null,
      status: 'completed' as const,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      photoAttribution: null,
      photoAttributions: [photo],
      subagents: [],
    };
    render(
      <AgentChat.Provider
        value={{
          ...chat,
          state: {
            ...chat.state,
            turns: [
              {
                turnId: 'search-turn',
                userText: null,
                attachmentCount: 0,
                pending: false,
                phase: 'completed',
                timing: null,
                outcome: null,
                items: [
                  {
                    ...search,
                    key: 'read',
                    name: 'read',
                    label: 'Reading page',
                    photoAttributions: [],
                  },
                  search,
                ],
              },
            ],
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const provider = screen.getByRole('link', { name: 'Pexels' });
    const summary = provider.closest('summary');
    expect(summary).not.toBeNull();
    expect(summary?.textContent).toBe('Searched images on Pexels');
    expect(provider.getAttribute('href')).toBe('https://www.pexels.com/');
    expect(provider.getAttribute('target')).toBe('_blank');
    expect(provider.getAttribute('rel')).toBe('noopener noreferrer');
    const activity = summary!.closest('details')!;
    expect(
      activity.parentElement?.closest('details')?.getAttribute('aria-label'),
    ).toBe('Agent activity');
    expect(
      screen.queryByRole('link', {
        name: `by ${photo.credit.replace(/^Photo by /, '').replace(/ on Pexels$/, '')}`,
      }),
    ).toBeNull();
    await user.click(provider);
    expect(browser.openExternal).toHaveBeenCalledWith(
      'https://www.pexels.com/',
    );
    expect(activity.open).toBe(false);
    expect(browser.create).not.toHaveBeenCalled();
    provider.focus();
    await user.keyboard('{Enter}');
    expect(browser.openExternal).toHaveBeenCalledTimes(2);
    expect(activity.open).toBe(false);
    await user.click(summary!);
    const credit = screen.getByRole('link', { name: 'by Ana Search' });
    expect(credit.closest('ol')).not.toBeNull();
    expect(credit.closest('details')).toBe(activity);
    expect(credit.getAttribute('href')).toBe(photo.pageUrl);
    await user.click(credit);
    expect(browser.openExternal).toHaveBeenLastCalledWith(photo.pageUrl);
    expect(browser.create).not.toHaveBeenCalled();
    expect(screen.getAllByRole('link', { name: 'Pexels' })).toHaveLength(1);
  });

  it('shows a Wikimedia result with its source and license', async () => {
    const user = userEvent.setup();
    const pageUrl = 'https://commons.wikimedia.org/wiki/File:Design.jpg';
    render(
      <AgentChat.Provider value={value()}>
        <AgentChat.ToolCard item={{
          kind: 'tool',
          key: 'search',
          name: 'search_images',
          label: 'Searched images on Pexels',
          status: 'completed',
          statusLabel: null,
          detail: null,
          changedIds: [],
          lookAssetRefs: [],
          photoAttribution: {
            credit: 'Photo by Author on Wikimedia Commons · CC0 1.0',
            pageUrl,
          },
          subagents: [],
        }} />
      </AgentChat.Provider>,
    );
    await user.click(screen.getByText('Searched images on Wikimedia Commons'));
    expect(
      screen.getByRole('link', { name: 'by Author on Wikimedia Commons · CC0 1.0' }).getAttribute('href'),
    ).toBe(pageUrl);
    expect(screen.queryByRole('link', { name: 'Pexels License' })).toBeNull();
  });

  it('shows a failed image search only inside its disclosure', async () => {
    const user = userEvent.setup();
    render(
      <AgentChat.Provider value={value()}>
        <AgentChat.ToolCard
          item={{
            kind: 'tool',
            key: 'search',
            name: 'search_images',
            label: 'Searching images on Pexels',
            statusLabel: 'Failed',
            status: 'failed',
            detail: 'Failed.',
            detailSeverity: 'error',
            changedIds: [],
            lookAssetRefs: [],
            photoAttribution: null,
            subagents: [],
          }}
        />
      </AgentChat.Provider>,
    );
    const summary = screen
      .getByRole('link', { name: 'Pexels' })
      .closest('summary')!;
    expect(summary.textContent).toBe('Searching images on Pexels (Failed)');
    expect(screen.queryByText('Failed.')).toBeNull();
    await user.click(summary);
    expect(screen.getByText('Failed.')).toBeTruthy();
  });

  it('does not repeat edit credits outside image search', () => {
    const chat = value();
    const photoAttributions = [
      {
        credit: 'Photo by Ana on Pexels',
        pageUrl: 'https://www.pexels.com/photo/1/',
      },
      {
        credit: 'Photo by Bo on Pexels',
        pageUrl: 'https://www.pexels.com/photo/2/',
      },
    ];
    const item = {
      kind: 'tool' as const,
      key: 'edit',
      name: 'edit',
      photoAttribution: null,
      photoAttributions,
      label: 'Editing photos',
      statusLabel: null,
      status: 'completed' as const,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      subagents: [],
    };
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: null,
      attachmentCount: 0,
      pending: false,
      phase: 'completed',
      timing: null,
      outcome: null,

      items: [item],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    for (const photo of photoAttributions)
      expect(
        screen.queryByRole('link', {
          name: `by ${photo.credit.replace(/^Photo by /, '').replace(/ on Pexels$/, '')}`,
        }),
      ).toBeNull();
  });

  it('does not turn an unrelated URL into a Pexels photo credit link', () => {
    const chat = value();
    const item = {
      kind: 'tool' as const,
      key: 'photo',
      name: 'place_image',
      photoAttribution: {
        credit: 'Photo by Someone',
        pageUrl: 'https://example.com/photo/1/',
      },
      label: 'Photo: Test',
      statusLabel: null,
      status: 'completed' as const,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      subagents: [],
    };
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: null,
      attachmentCount: 0,
      pending: false,
      phase: 'completed',
      timing: null,
      outcome: null,

      items: [item],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(
      screen.queryByRole('link', { name: item.photoAttribution.credit }),
    ).toBeNull();
  });
  it('keeps streamed text and tool status available to the live log', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Build a card',
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      timing: null,
      outcome: null,

      items: [
        {
          kind: 'text',
          key: 'text:1',
          text: 'Working on the card',
          streaming: true,
        },
        {
          kind: 'tool',
          key: 'tool:1',
          name: 'edit',
          photoAttribution: null,
          label: 'Editing: Card',
          statusLabel: null,
          status: 'running',
          detail: null,
          changedIds: [],
          lookAssetRefs: [],
          subagents: [],
        },
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const log = screen.getByRole('log', { name: 'Agent conversation' });
    expect(log.getAttribute('aria-live')).toBe('polite');
    for (const node of [
      within(log).getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent === 'Working on the card',
      ),
      within(log).getByRole('status', { name: 'Current activity' }),
    ]) {
      expect(node.closest('[aria-busy="true"]')).toBeNull();
    }
    expect(
      within(log).getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Editing: Card');
  });

  it('keeps image inspection separate and only mounts its images after the user expands it', async () => {
    const user = userEvent.setup();
    const chat = value();
    const renderLookImage = vi.fn((assetRef: string) => (
      <AgentChat.LookThumbnail src={`https://example.test/${assetRef}.png`} />
    ));
    const tool: Extract<AgentChatItemView, { kind: 'tool' }> = {
      kind: 'tool',
      key: 'read',
      name: 'read',
      label: 'Reading page',
      status: 'completed',
      statusLabel: null,
      detail: null,
      changedIds: [],
      lookAssetRefs: [],
      photoAttribution: null,
      subagents: [],
    };
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 'preview-turn',
      userText: null,
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      timing: null,
      outcome: null,
      items: [
        tool,
        {
          ...tool,
          key: 'preview',
          name: 'look',
          label: 'Viewed an image',
          lookAssetRefs: ['first', 'second'],
        },
        { ...tool, key: 'guide', name: 'guide', label: 'Guidance' },
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, meta: { ...chat.meta, renderLookImage } }}
      >
        <AgentChat.Turn turn={turn} />
      </AgentChat.Provider>,
    );
    const preview = screen.getByRole('group', { name: 'Viewed an image' });
    expect(preview.closest('[aria-label="Work between messages"]')).toBeNull();
    expect(
      screen
        .getByRole('group', { name: 'Reading page' })
        .querySelector('summary'),
    ).toBeNull();
    expect(
      screen.getByRole('group', { name: 'Guidance' }).querySelector('summary'),
    ).toBeNull();
    expect(renderLookImage).not.toHaveBeenCalled();
    expect(screen.queryByRole('img', { name: 'Design preview' })).toBeNull();
    await user.click(
      within(preview).getByText('Viewed an image', { exact: true }),
    );
    expect(
      screen
        .getAllByRole('img', { name: 'Design preview' })
        .map((image) => image.getAttribute('src')),
    ).toEqual([
      'https://example.test/first.png',
      'https://example.test/second.png',
    ]);
    await user.click(
      within(preview).getByText('Viewed an image', { exact: true }),
    );
    expect(screen.queryByRole('img', { name: 'Design preview' })).toBeNull();
  });

  it('removes the image disclosure when originals disappear and omits broken images', async () => {
    const user = userEvent.setup();
    const chat = value();
    const client = new QueryClient();
    let exists = true;
    const read = vi.fn(async (source: { kind: string; assetRef?: string }) =>
      source.assetRef === 'missing'
        ? null
        : source.assetRef === 'broken'
          ? 'asset://broken'
          : exists
            ? 'asset://valid'
            : null,
    );
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      'src',
    )!;
    const setter = vi
      .spyOn(HTMLImageElement.prototype, 'src', 'set')
      .mockImplementation(function (this: HTMLImageElement, src: string) {
        descriptor.set!.call(this, src);
        if (src)
          queueMicrotask(() =>
            this.dispatchEvent(
              new Event(src === 'asset://broken' ? 'error' : 'load'),
            ),
          );
      });
    try {
      render(
        <QueryClientProvider client={client}>
          <AgentChat.Provider
            value={{
              ...chat,
              meta: {
                ...chat.meta,
                renderImageInspection: (sources, render) => (
                  <AgentChatImageInspection
                    scope='s1'
                    sources={sources}
                    read={read}
                  >
                    {render}
                  </AgentChatImageInspection>
                ),
              },
            }}
          >
            <AgentChat.ToolCard
              item={{
                kind: 'tool',
                key: 'inspection',
                name: 'look',
                label: 'Viewed an image',
                status: 'completed',
                statusLabel: null,
                detail: null,
                changedIds: [],
                lookAssetRefs: ['valid', 'missing', 'broken'],
                photoAttribution: null,
                subagents: [],
              }}
            />
          </AgentChat.Provider>
        </QueryClientProvider>,
      );
      const row = screen.getByRole('group', { name: 'Viewed an image' });
      expect(row.querySelector('summary')).toBeNull();
      await waitFor(() =>
        expect(
          screen
            .getByRole('group', { name: 'Viewed an image' })
            .querySelector('summary'),
        ).not.toBeNull(),
      );
      await user.click(screen.getByText('Viewed an image', { exact: true }));
      expect(
        screen.getAllByRole('img', { name: 'Design preview' }),
      ).toHaveLength(1);
      expect(screen.getByRole('img').getAttribute('src')).toBe('asset://valid');
      exists = false;
      await act(async () => {
        await client.invalidateQueries();
      });
      await waitFor(() =>
        expect(
          screen.getByRole('group', { name: 'Viewed an image' }).tagName,
        ).toBe('DIV'),
      );
      expect(screen.queryByRole('img')).toBeNull();
      expect(screen.queryByText('Preview')).toBeNull();
    } finally {
      setter.mockRestore();
      client.clear();
    }
  });

  it.each([null, 'Failed.'])(
    'only offers a disclosure for a missing image if there is a failure to show (%s)',
    async (detail) => {
      const user = userEvent.setup();
      const chat = value();
      render(
        <AgentChat.Provider
          value={{
            ...chat,
            meta: {
              ...chat.meta,
              renderImageInspection: (_sources, render) => render(null),
            },
          }}
        >
          <AgentChat.ToolCard
            item={{
              kind: 'tool',
              key: 'missing',
              name: 'look',
              label: 'Viewed an image',
              status: detail ? 'failed' : 'completed',
              statusLabel: detail ? 'Failed' : null,
              detailSeverity: detail ? 'error' : undefined,
              detail,
              changedIds: [],
              lookAssetRefs: ['missing-image'],
              photoAttribution: null,
              subagents: [],
            }}
          />
        </AgentChat.Provider>,
      );
      const name = detail ? 'Viewed an image (Failed)' : 'Viewed an image';
      const row = screen.getByRole('group', { name });
      const summary = row.querySelector('summary');
      if (detail) {
        expect(summary?.textContent).toBe(name);
        expect(row.hasAttribute('open')).toBe(false);
        await user.click(summary!);
        expect(screen.getByRole('alert').textContent).toBe(detail);
      } else {
        expect(row.tagName).toBe('DIV');
        expect(summary).toBeNull();
        expect(row.querySelector('svg')).toBeNull();
      }
      expect(screen.queryByText('Preview')).toBeNull();
    },
  );

  it.each(['native:codex:view_image', 'native:claude:view_image'])(
    'shows a native image when its %s inspection tool is expanded',
    async (name) => {
      const user = userEvent.setup();
      const chat = value();
      const renderFile = vi.fn((file: { path: string }, alt?: string) => (
        <img src={`asset://localhost${file.path}`} alt={alt} />
      ));
      render(
        <AgentChat.Provider
          value={{
            ...chat,
            state: {
              ...chat.state,
              artifacts: [
                {
                  seq: 7,
                  artifact: {
                    kind: 'file',
                    id: 'native-preview',
                    references: ['/workspace/preview.png'],
                    file: { deviceId: 'mac', path: '/workspace/preview.png' },
                  },
                },
              ],
            },
            meta: { ...chat.meta, renderFile },
          }}
        >
          <AgentChat.ToolCard
            item={{
              kind: 'tool',
              key: 'view-image',
              name,
              label: 'Viewed an image',
              status: 'completed',
              statusLabel: null,
              detail: null,
              changedIds: [],
              lookAssetRefs: ['artifact:native-preview'],
              photoAttribution: null,
              subagents: [],
            }}
          />
        </AgentChat.Provider>,
      );
      expect(renderFile).not.toHaveBeenCalled();
      await user.click(screen.getByText('Viewed an image', { exact: true }));
      expect(
        screen.getByRole('img', { name: 'Preview' }).getAttribute('src'),
      ).toBe('asset://localhost/workspace/preview.png');
      expect(renderFile).toHaveBeenCalledWith(
        { deviceId: 'mac', path: '/workspace/preview.png' },
        'Preview',
      );
    },
  );

  it('renders a turn with a tool and nested child', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: false,
      phase: 'completed',
      timing: null,
      outcome: null,
      items: [
        {
          kind: 'tool',
          key: 'tool:e',
          name: 'edit',
          photoAttribution: null,
          label: 'Editing: Hero · 2 layers',
          statusLabel: null,
          status: 'completed',
          detail: null,
          changedIds: ['hero'],
          lookAssetRefs: ['asset-1'],
          subagents: [],
        },
        {
          kind: 'child',
          key: 'child:c',
          label: 'Agent 1',
          statusLabel: 'Done',
          status: 'completed' as const,
          done: true,
          childSessionId: 'c',
          frameId: 'f1',
          brief: 'Build a card',

          items: [
            {
              kind: 'text',
              key: 'text:c',
              text: 'I added a card.',
              streaming: false,
            },
          ],
        },
      ],
    };
    render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.getByText('Make a hero')).toBeTruthy();
    expect(screen.queryByText('asset-1')).toBeNull();
    const activity = screen.getByRole('group', {
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(activity.open).toBe(false);
    await user.click(within(activity).getByText('Worked', { exact: true }));
    const tool = within(activity).getByRole('group', {
      name: 'Editing: Hero · 2 layers',
    });
    await user.click(
      within(tool).getByText('Editing: Hero · 2 layers', {
        exact: true,
      }),
    );
    expect(within(tool).queryByText(/Check:/)).toBeNull();
    const child = within(activity).getByRole('group', {
      name: 'Agent 1 (Done)',
    });
    await user.click(
      within(child).getByText('Agent 1 (Done)', { exact: true }),
    );
    expect(screen.getByText('I added a card.')).toBeTruthy();
    expect(screen.getByText('Build a card')).toBeTruthy();
    expect(screen.queryByText(/Score:/)).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Zoom to frame: Agent 1' }),
    );
    expect(actions.zoomToFrame).toHaveBeenCalledWith('f1');
    expect(screen.queryByRole('region', { name: 'Design review' })).toBeNull();
  });

  it('shows a single edit without a disclosure or layer selection action', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: null,
      attachmentCount: 0,
      pending: false,
      phase: 'completed',
      timing: null,
      outcome: null,

      items: [
        {
          kind: 'tool',
          key: 'tool:e',
          name: 'edit',
          photoAttribution: null,
          label: 'Editing: Hero',
          statusLabel: null,
          status: 'completed',
          detail: null,
          changedIds: ['hero'],
          lookAssetRefs: [],
          subagents: [],
        },
      ],
    };
    const view = render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.queryByRole('button', { name: 'Undo turn' })).toBeNull();
    const activity = screen.getByRole('group', {
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(activity.open).toBe(false);
    await user.click(within(activity).getByText('Worked', { exact: true }));
    const tool = within(activity).getByRole('group', {
      name: 'Editing: Hero',
    });
    expect(tool.querySelector('summary')).toBeNull();
    expect(
      within(activity).queryByRole('group', { name: 'Work between messages' }),
    ).toBeNull();
    expect(
      within(activity).queryByRole('button', {
        name: 'Select changed layers: Editing: Hero',
      }),
    ).toBeNull();
    view.rerender(
      <AgentChat.Provider
        value={{
          ...chat,
          state: { ...chat.state, turns: [turn] },
          meta: { ...chat.meta, undoableTurnIds: new Set(['t1']) },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.queryByRole('button', { name: 'Undo turn' })).toBeNull();
  });

  it('shows a loading thumbnail and later its image', () => {
    const view = render(<AgentChat.LookThumbnail src={null} />);
    expect(
      screen
        .getByRole('img', { name: 'Design preview' })
        .getAttribute('aria-busy'),
    ).toBe('true');
    view.rerender(
      <AgentChat.LookThumbnail src='data:image/png;base64,iVBORw0KGgo=' />,
    );
    expect(
      (
        screen.getByRole('img', { name: 'Design preview' }) as HTMLImageElement
      ).getAttribute('src'),
    ).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('offers retry only when the outcome belongs to the retryable turn', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Try again',
      attachmentCount: 0,
      pending: false,
      phase: 'failed',
      timing: null,
      items: [],

      outcome: {
        id: 'failed',
        severity: 'error',
        message: 'Model unavailable',
        action: 'retry-turn',
      },
    };
    const state = { ...chat.state, turns: [turn] };
    const view = render(
      <AgentChat.Provider value={{ ...chat, state }}>
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.getByText('Model unavailable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    view.rerender(
      <AgentChat.Provider
        value={{
          ...chat,
          state,
          meta: { ...chat.meta, retryableTurnId: 't1' },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.retryTurn).toHaveBeenCalledWith('t1');
  });

  it("writes the outcome as the agent's closing line, an alert only for an error", () => {
    const chat = value();
    const turn = (
      severity: 'info' | 'error',
    ): AgentChatContextValue['state']['turns'][number] => ({
      turnId: 't1',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: false,
      phase: severity === 'error' ? 'failed' : 'cancelled',
      timing: null,
      items: [],

      outcome: {
        id: severity,
        severity,
        message: severity === 'error' ? 'Model unavailable' : 'Stopped.',
      },
    });
    const view = render(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn('info')] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const stopped = screen.getByText('Stopped.');
    expect(stopped.tagName).toBe('P');
    expect(stopped.getAttribute('role')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    view.rerender(
      <AgentChat.Provider
        value={{ ...chat, state: { ...chat.state, turns: [turn('error')] } }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.tagName).toBe('P');
    expect(alert.textContent).toBe('Model unavailable');
  });

  it('offers Try again even when the turn can be undone', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: false,
      phase: 'failed',
      timing: null,
      items: [],

      outcome: {
        id: 'failed',
        severity: 'error',
        message: 'Model unavailable',
        action: 'retry-turn',
      },
    };
    render(
      <AgentChat.Provider
        value={{
          ...chat,
          state: { ...chat.state, turns: [turn] },
          meta: {
            ...chat.meta,
            retryableTurnId: 't1',
            undoableTurnIds: new Set(['t1']),
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(screen.queryByRole('button', { name: 'Undo turn' })).toBeNull();
    await user.click(retry);
    expect(actions.retryTurn).toHaveBeenCalledWith('t1');
  });
});

it('keeps completed tools under one Thinking disclosure until later assistant text starts', async () => {
  const chat = value();
  const user = userEvent.setup();
  let timeline = EMPTY_AGENT_TIMELINE;
  let seq = 0;
  const append = (...payloads: AgentSessionEventPayload[]) => {
    timeline = foldAgentEvents(
      timeline,
      payloads.map((payload) => ({
        seq: ++seq,
        turnId: 'live-work',
        sessionPath: [],
        createdAt: '2026-10-27T22:00:00.000Z',
        payload,
      })),
    );
  };
  const content = () => (
    <AgentChat.Provider
      value={{
        ...chat,
        state: {
          ...chat.state,
          turns: buildAgentChatView({ timeline, pending: [] }),
        },
      }}
    >
      <AgentChat.Timeline />
    </AgentChat.Provider>
  );
  append(
    { kind: 'turn.started', ordinal: 1 },
    {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'icons',
      name: 'search_icons',
      subject: null,
      count: 0,
    },
    {
      kind: 'tool.completed',
      toolCallId: 'icons',
      name: 'search_icons',
      subject: null,
      count: 0,
      changedIds: [],
      lint: null,
    },
    {
      kind: 'tool.completed',
      toolCallId: 'icon',
      name: 'place_icon',
      subject: 'star',
      count: 1,
      changedIds: [],
      lint: null,
    },
    {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'guide',
      name: 'guide',
      subject: null,
      count: 0,
    },
  );
  const view = render(content());
  const group = screen.getByRole('group', {
    name: 'Work between messages',
  }) as HTMLDetailsElement;
  expect(group.querySelector('summary')!.textContent).toBe('Thinking…');
  expect(
    screen.getAllByRole('status', { name: 'Current activity' }),
  ).toHaveLength(1);
  await user.click(group.querySelector('summary')!);
  expect(group.open).toBe(true);
  expect(within(group).queryByRole('group', { name: 'Guidance' })).toBeNull();
  append({
    kind: 'tool.completed',
    toolCallId: 'guide',
    name: 'guide',
    subject: null,
    count: 0,
    changedIds: [],
    lint: null,
  });
  view.rerender(content());
  expect(within(group).queryByRole('group', { name: 'Guidance' })).toBeNull();
  expect(group.querySelector('summary')!.textContent).toBe('Thinking…');
  expect(
    screen.getAllByRole('status', { name: 'Current activity' }),
  ).toHaveLength(1);
  append({
    kind: 'message.received',
    messageId: 'steer-live',
    text: 'Use green',
    attachmentIds: [],
  });
  view.rerender(content());
  expect(group.querySelector('summary')!.textContent).toBe('Thinking…');
  expect(
    screen.getAllByRole('status', { name: 'Current activity' }),
  ).toHaveLength(1);
  append({ kind: 'message.delta', step: 1, attempt: 1, delta: '' });
  view.rerender(content());
  expect(group.querySelector('summary')!.textContent).toBe('Thinking…');
  append({
    kind: 'message.delta',
    step: 1,
    attempt: 1,
    delta: 'The next step.',
  });
  view.rerender(content());
  expect(group.querySelector('summary')!.textContent).toBe('Icon: star');
  expect(group.open).toBe(true);
  expect(
    screen.getByRole('status', { name: 'Current activity' }).textContent,
  ).toBe('Thinking…');
  expect(
    screen
      .getByText(
        (_, element) =>
          element?.tagName === 'P' && element.textContent === 'The next step.',
      )
      .closest('details'),
  ).toBeNull();
});

it('binds the lost-connection Retry button to connection recovery', async () => {
  const user = userEvent.setup();
  const base = value();
  render(
    <AgentChat.Provider
      value={{
        ...base,
        state: {
          ...base.state,
          running: true,
          notices: [
            {
              id: 'agent-connection:lost',
              severity: 'warning',
              message:
                'Connection lost. The agent’s current progress is unknown.',
              action: 'retry-connection',
            },
          ],
        },
      }}
    >
      <AgentChat.Composer />
    </AgentChat.Provider>,
  );
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  expect(actions.retryConnection).toHaveBeenCalledOnce();
  expect(actions.retryTurn).not.toHaveBeenCalled();
  expect(actions.send).not.toHaveBeenCalled();
});

it('shows unknown progress without a working timer while connection is lost, then restores the same running turn', () => {
  const chat = value();
  const turn: AgentChatContextValue['state']['turns'][number] = {
    turnId: 'running-turn',
    userText: 'Make a hero',
    attachmentCount: 0,
    pending: false,
    phase: 'running',
    outcome: null,
    items: [],
    timing: { startedAtMs: Date.now(), endedAtMs: null },
  };
  const view = render(
    <AgentChat.Provider
      value={{
        ...chat,
        state: {
          ...chat.state,
          running: true,
          connectionLost: true,
          turns: [turn],
        },
      }}
    >
      <AgentChat.Timeline />
    </AgentChat.Provider>,
  );
  expect(screen.getByText('Connection lost')).toBeTruthy();
  expect(screen.queryByRole('timer')).toBeNull();
  expect(screen.queryByText('Worked for')).toBeNull();
  view.rerender(
    <AgentChat.Provider
      value={{
        ...chat,
        state: {
          ...chat.state,
          running: true,
          connectionLost: false,
          turns: [turn],
        },
      }}
    >
      <AgentChat.Timeline />
    </AgentChat.Provider>,
  );
  expect(screen.getByRole('timer').textContent).toContain('Working for');
});

describe('tool grouping and search disclosure', () => {
  const tool = (
    key: string,
    name = 'read',
  ): Extract<AgentChatItemView, { kind: 'tool' }> => ({
    kind: 'tool',
    key,
    name,
    label: `Reading: ${key}`,
    status: 'completed',
    statusLabel: null,
    detail: null,
    changedIds: [],
    lookAssetRefs: [],
    photoAttribution: null,
    subagents: [],
  });
  const turn = (
    items: readonly AgentChatItemView[],
  ): AgentChatContextValue['state']['turns'][number] => ({
    turnId: 'group-turn',
    userText: null,
    attachmentCount: 0,
    pending: false,
    phase: 'running',
    timing: null,
    outcome: null,
    items,
  });

  it('shows one action for all changed layers after the turn ends', async () => {
    const user = userEvent.setup();
    const chat = value();
    const finished = {
      ...turn([]),
      phase: 'completed' as const,
      changedIds: ['hero', 'footer'],
    };
    render(
      <AgentChat.Provider value={chat}>
        <AgentChat.Turn turn={finished} />
      </AgentChat.Provider>,
    );
    await user.click(screen.getByRole('button', { name: 'Show changes' }));
    expect(chat.actions.selectLayers).toHaveBeenCalledWith(['hero', 'footer']);
  });

  it.each(['tool row', 'work summary'] as const)(
    'labels a failed %s and exposes the error on expansion',
    async (presentation) => {
      const user = userEvent.setup();
      const item = {
        ...tool('edit', 'edit'),
        label: 'Editing',
        status: 'failed' as const,
        statusLabel: 'Failed',
        detail: 'Read this layer before editing.',
        detailSeverity: 'error' as const,
      };
      render(
        <AgentChat.Provider value={value()}>
          {presentation === 'tool row' ? (
            <AgentChat.ToolCard item={item} />
          ) : (
            <AgentChat.Turn turn={{ ...turn([item]), phase: 'completed' }} />
          )}
        </AgentChat.Provider>,
      );
      if (presentation === 'work summary')
        await user.click(
          screen
            .getByRole('group', { name: 'Agent activity' })
            .querySelector('summary')!,
        );
      const row = screen.getByRole('group', { name: 'Editing (Failed)' });
      if (presentation === 'tool row') {
        expect(row.hasAttribute('open')).toBe(false);
        expect(row.querySelector('summary')?.textContent).toBe('Editing (Failed)');
        await user.click(row.querySelector('summary')!);
      } else {
        expect(row.querySelector('summary')).toBeNull();
      }
      expect(screen.getByRole('alert').textContent).toBe(item.detail);
    },
  );

  it('uses one disclosure for homogeneous work, preserves its identity, and exposes all failures and results', async () => {
    const user = userEvent.setup();
    const first = {
      ...tool('failed'),
      status: 'failed' as const,
      statusLabel: 'Failed',
      detail: 'First failure',
      detailSeverity: 'error' as const,
    };
    const second = { ...tool('success'), detail: 'Second result' };
    const chat = value();
    const content = (items: readonly AgentChatItemView[]) => (
      <AgentChat.Provider value={chat}>
        <AgentChat.Turn turn={turn(items)} />
      </AgentChat.Provider>
    );
    const view = render(content([first, second]));
    const group = screen.getByRole('group', {
      name: 'Reading page',
    });
    expect(group.closest('[aria-label="Work between messages"]')).toBeNull();
    await user.click(group.querySelector('summary')!);
    expect(screen.getByText('Reading: failed (Failed)')).toBeTruthy();
    expect(screen.getByText('First failure')).toBeTruthy();
    await user.click(within(group).getByText('Reading: success'));
    expect(screen.getByText('Second result')).toBeTruthy();
    view.rerender(content([first, second, tool('third')]));
    const updated = screen.getByRole('group', {
      name: 'Reading page',
    });
    expect(updated).toBe(group);
    expect(updated.hasAttribute('open')).toBe(true);
  });

  it.each(['look', 'native:codex:view_image', 'native:claude:view_image'])(
    'uses a plural image header for repeated %s calls and retains their individual previews',
    async (name) => {
      const user = userEvent.setup();
      const chat = value();
      render(
        <AgentChat.Provider value={chat}>
          <AgentChat.Turn
            turn={turn([
              {
                ...tool('first-image', name),
                label: 'Viewed an image',
                lookAssetRefs: ['first-preview'],
              },
              {
                ...tool('second-image', name),
                label: 'Viewed an image',
                lookAssetRefs: ['second-preview'],
              },
            ])}
          />
        </AgentChat.Provider>,
      );
      const group = screen.getByRole('group', { name: 'Viewed images' });
      expect(group.querySelector('summary')?.textContent).toBe('Viewed images');
      await user.click(group.querySelector('summary')!);
      const calls = within(group).getAllByRole('group', {
        name: 'Viewed an image',
      });
      expect(calls).toHaveLength(2);
      await user.click(calls[0]!.querySelector('summary')!);
      expect(screen.getByText('first-preview')).toBeTruthy();
      await user.click(calls[1]!.querySelector('summary')!);
      expect(screen.getByText('second-preview')).toBeTruthy();
    },
  );

  it('keeps the current tool visible on a group even when a later call already completed', () => {
    const chat = value();
    const running = { ...tool('first'), status: 'running' as const };
    render(
      <AgentChat.Provider value={chat}>
        <AgentChat.Turn turn={turn([running, tool('later')])} />
      </AgentChat.Provider>,
    );
    const group = screen.getByRole('group', { name: 'Reading page' });
    expect(
      within(group).getByRole('status', { name: 'Current activity' })
        .textContent,
    ).toBe('Reading page');
  });

  it('groups only adjacent calls inside mixed work and separate child scopes', async () => {
    const user = userEvent.setup();
    const chat = value();
    render(
      <AgentChat.Provider value={chat}>
        <AgentChat.Turn
          turn={turn([
            tool('a'),
            tool('b'),
            { ...tool('edit'), name: 'edit', label: 'Editing' },
            tool('c'),
            tool('d'),
            {
              kind: 'child',
              key: 'child',
              label: 'Child',
              status: 'running',
              statusLabel: null,
              done: false,
              childSessionId: 'child',
              frameId: null,
              brief: null,
              items: [tool('e'), tool('f')],
            },
          ])}
        />
      </AgentChat.Provider>,
    );
    const work = screen.getByRole('group', { name: 'Work between messages' });
    await user.click(work.querySelector('summary')!);
    const child = screen.getByRole('group', { name: 'Child' });
    const groups = screen.getAllByRole('group', { name: 'Reading page' });
    expect(groups.filter((group) => !child.contains(group))).toHaveLength(2);
    expect(
      within(child).getByRole('group', { name: 'Reading page' }),
    ).toBeTruthy();
    await user.click(child.querySelector('summary')!);
    expect(child.hasAttribute('open')).toBe(true);
  });

  it('shows no search arrow until results or useful errors arrive and uses the domain status label', async () => {
    const user = userEvent.setup();
    const search = {
      ...tool('search', 'search_images'),
      label: 'Searching images on Pexels',
      status: 'running' as const,
    };
    const chat = value();
    const content = (
      item: typeof search | Extract<AgentChatItemView, { kind: 'tool' }>,
    ) => (
      <AgentChat.Provider value={chat}>
        <AgentChat.ToolCard item={item} />
      </AgentChat.Provider>
    );
    const view = render(content(search));
    expect(
      screen.getByRole('link', { name: 'Pexels' }).closest('summary'),
    ).toBeNull();
    view.rerender(
      content({
        ...search,
        status: 'completed',
        label: 'Searched images on Pexels',
        photoAttributions: [
          {
            credit: 'Photo by Author on Pexels',
            pageUrl: 'https://www.pexels.com/photo/1/',
          },
        ],
      }),
    );
    const summary = screen
      .getByRole('link', { name: 'Pexels' })
      .closest('summary');
    expect(summary?.textContent).toBe('Searched images on Pexels');
    await user.click(summary!);
    expect(screen.getByRole('link', { name: 'by Author' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Pexels License' })).toBeTruthy();
    view.rerender(
      content({
        ...search,
        status: 'failed',
        statusLabel: 'Failed',
        detail: 'Search unavailable',
        detailSeverity: 'error',
      }),
    );
    expect(
      screen.getByRole('link', { name: 'Pexels' }).closest('summary')
        ?.textContent,
    ).toBe('Searching images on Pexels (Failed)');
  });

  it.each([1, 2])(
    'uses one current indicator for %i live searches, then restores Thinking after success or failure',
    (count) => {
      vi.useFakeTimers();
      const chat = value();
      const searches = Array.from({ length: count }, (_, index) => ({
        ...tool(`search-${index}`, 'search_images'),
        label: 'Searching images on Pexels',
        status: 'running' as const,
      }));
      const content = (items: readonly AgentChatItemView[]) => (
        <AgentChat.Provider value={chat}>
          <AgentChat.Turn
            turn={{
              ...turn(items),
              activity: {
                entries: [],
                current: { kind: 'item', key: searches.at(-1)!.key },
              },
            }}
          />
        </AgentChat.Provider>
      );
      const view = render(content(searches));
      const current = screen.getAllByRole('status', {
        name: 'Current activity',
      });
      expect(current).toHaveLength(1);
      expect(current[0]!.textContent).toBe('Searching images on Pexels');
      for (const status of ['completed', 'failed'] as const) {
        view.rerender(
          content(
            searches.map((item) => ({
              ...item,
              status,
              label:
                status === 'completed'
                  ? 'Searched images on Pexels'
                  : item.label,
              statusLabel: status === 'failed' ? 'Failed' : null,
            })),
          ),
        );
        if (status === 'completed') {
          expect(
            screen.getByRole('status', { name: 'Current activity' })
              .textContent,
          ).toBe('Searching images on Pexels');
        }
        act(() => vi.advanceTimersByTime(2_000));
        const thinking = screen.getAllByRole('status', {
          name: 'Current activity',
        });
        expect(thinking).toHaveLength(1);
        expect(thinking[0]!.textContent).toBe('Thinking…');
        expect(thinking[0]!.querySelector('a')).toBeNull();
      }
    },
  );

  it('shows fallback thumbnails and numbered credits inside an expanded Pexels search group', async () => {
    const user = userEvent.setup();
    const chat = value();
    const thumbnailUrl =
      'https://images.pexels.com/photos/1/pexels-photo-1.jpeg?w=280';
    const timeline = foldAgentEvents(
      EMPTY_AGENT_TIMELINE,
      [1, 2].map(
        (seq): AgentSessionEvent => ({
          seq,
          turnId: 'group-turn',
          sessionPath: [],
          createdAt: '2026-11-05T00:00:00Z',
          payload: {
            kind: 'tool.completed',
            toolCallId: `search-${seq}`,
            name: 'search_images',
            subject: null,
            count: 0,
            changedIds: [],
            lint: null,
            photoAttributions: [
              {
                credit: 'Photo by Author on Pexels',
                pageUrl: 'https://www.pexels.com/photo/1/',
                thumbnailUrl,
              },
            ],
          },
        }),
      ),
    );
    render(
      <AgentChat.Provider value={chat}>
        <AgentChat.Turn
          turn={buildAgentChatView({ timeline, pending: [] })[0]!}
        />
      </AgentChat.Provider>,
    );

    const label = 'Searched images on Pexels';
    const [group] = screen.getAllByRole('group', { name: label });
    await user.click(group!.querySelector('summary')!);
    const calls = within(group!).getAllByRole('group', { name: label });
    expect(calls).toHaveLength(2);
    const [firstCall] = calls;
    expect(within(firstCall!).queryByRole('img')).toBeNull();
    await user.click(firstCall!.querySelector('summary')!);
    const image = within(firstCall!).getByRole('img');
    expect(image.getAttribute('src')).toBe(thumbnailUrl);
    expect(image.getAttribute('loading')).toBe('lazy');
    expect(image.getAttribute('referrerpolicy')).toBe('no-referrer');
    const credit = within(firstCall!).getByRole('link', { name: 'by Author' });
    expect(credit.closest('ol')).toBeTruthy();
    expect(credit.getAttribute('href')).toBe('https://www.pexels.com/photo/1/');

    fireEvent.error(image);
    expect(within(firstCall!).queryByRole('img')).toBeNull();
    expect(within(firstCall!).getByRole('link', { name: 'by Author' })).toBe(
      credit,
    );
  });

  it('keeps repeated empty searches arrowless, then exposes every call after results arrive', () => {
    const chat = value();
    const search = {
      ...tool('search', 'search_images'),
      label: 'Searching images on Pexels',
      status: 'running' as const,
    };
    const content = (items: readonly AgentChatItemView[]) => (
      <AgentChat.Provider value={chat}>
        <AgentChat.Turn turn={turn(items)} />
      </AgentChat.Provider>
    );
    const view = render(content([search, { ...search, key: 'search-2' }]));
    expect(
      screen.getByRole('link', { name: 'Pexels' }).closest('summary'),
    ).toBeNull();
    view.rerender(
      content([
        search,
        { ...search, key: 'search-2', detail: 'Result details' },
      ]),
    );
    expect(
      screen.getAllByRole('link', { name: 'Pexels' })[0]!.closest('summary'),
    ).not.toBeNull();
  });
});

it.each(['root', 'child'] as const)(
  'keeps an action card in the live activity and moves it below the completed reply (%s)',
  (scope) => {
    const base = value();
    const publishScope = scope === 'child' ? ['child'] : [];
    const event = (
      seq: number,
      payload: AgentSessionEventPayload,
      sessionPath: string[] = [],
    ): AgentSessionEvent => ({
      seq,
      payload,
      turnId: sessionPath.length ? 'child-turn' : 'ui-turn',
      sessionPath,
      createdAt: '2026-11-05T00:00:00Z',
    });
    const events = [
      event(1, { kind: 'turn.started', ordinal: 1 }),
      event(2, {
        kind: 'agent.spawned',
        childSessionId: 'child',
        childTurnId: 'child-turn',
        toolCallId: 'spawn',
        index: 0,
        frameId: null,
        name: 'Assistant',
        brief: 'Prepare a preview',
        modelId: 'test',
      }),
      event(3, {
        kind: 'message.completed',
        step: 0,
        text: 'The hero is ready.',
      }),
      event(
        4,
        {
          kind: 'tool.started',
          step: 1,
          toolCallId: 'publish',
          name: 'show_in_chat',
          subject: null,
          count: 0,
        },
        publishScope,
      ),
      event(
        5,
        {
          kind: 'artifact.available',
          toolCallId: 'publish',
          artifact: {
            kind: 'ui',
            component: 'action-card',
            id: 'ui:milestone',
            title: 'Visit preview',
            action: { type: 'open-browser', url: 'https://example.com' },
            references: [],
          },
        },
        publishScope,
      ),
      event(6, {
        kind: 'message.completed',
        step: 1,
        text: 'The remaining sections are ready.',
      }),
    ];
    const renderTimeline = (events: AgentSessionEvent[]) => {
      const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
      const turns = buildAgentChatView({ timeline, pending: [] });
      return (
        <AgentChat.Provider
          value={{
            ...base,
            state: { ...base.state, turns, artifacts: timeline.artifacts },
          }}
        >
          <AgentChat.Timeline />
        </AgentChat.Provider>
      );
    };
    const { rerender } = render(renderTimeline(events));
    const card = screen.getByText('Visit preview');
    expect(screen.queryByText(/show_in_chat/)).toBeNull();
    const before = screen.getByText('The hero is ready.');
    const after = screen.getByText('The remaining sections are ready.');
    expect(card.closest('[aria-label="Agent activity"]')).not.toBeNull();
    expect(
      before.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      card.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    rerender(
      renderTimeline([
        ...events,
        event(
          7,
          {
            kind: 'tool.completed',
            toolCallId: 'publish',
            name: 'show_in_chat',
            subject: null,
            count: 0,
            changedIds: [],
            lint: null,
          },
          publishScope,
        ),
        event(8, { kind: 'turn.completed' }),
      ]),
    );
    const moved = screen.getByText('Visit preview');
    const reply = screen.getByText('The remaining sections are ready.');
    expect(screen.queryByText(/show_in_chat/)).toBeNull();
    expect(moved.closest('[aria-label="Agent activity"]')).toBeNull();
    expect(
      reply.compareDocumentPosition(moved) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      screen.getAllByRole('button', { name: 'Show preview' }),
    ).toHaveLength(1);
  },
);

it.each([
  null,
  'Done.',
  '![Open](artifact:ui:visible) Done.',
  '![Open](artifact:ui:visible) ![Again](artifact:ui:visible)',
  '![Open][preview]\n\n[preview]: artifact:ui:visible',
  '`![Open](artifact:ui:visible)`',
  '![Open](artifact:ui:missing)',
  '[^unused]: text ![Open](artifact:ui:visible)',
  'https://example.com/![Open](artifact:ui:visible)',
])(
  'shows a published card once below the response even if the tool runs first: %s',
  (text) => {
    const base = value();
    const event = (
      seq: number,
      payload: AgentSessionEventPayload,
    ): AgentSessionEvent => ({
      seq,
      payload,
      turnId: 'ui-turn',
      sessionPath: [],
      createdAt: '2026-11-05T00:00:00Z',
    });
    const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, [
      event(1, {
        kind: 'artifact.available',
        toolCallId: 'publish',
        artifact: {
          kind: 'ui',
          component: 'action-card',
          id: 'ui:visible',
          title: 'Visit preview',
          action: { type: 'open-browser', url: 'https://example.com' },
          references: [],
        },
      }),
      ...(text === null
        ? []
        : [event(2, { kind: 'message.completed', step: 0, text })]),
      event(3, { kind: 'turn.completed' }),
    ]);
    const turns = buildAgentChatView({ timeline, pending: [] });
    const input = {
      ...base,
      state: { ...base.state, turns, artifacts: timeline.artifacts },
    };
    render(
      <AgentChat.Provider value={input}>
        <AgentChat.Timeline />
      </AgentChat.Provider>,
    );
    expect(screen.getAllByText('Visit preview')).toHaveLength(1);
    expect(
      screen.getAllByRole('button', { name: 'Show preview' }),
    ).toHaveLength(1);
    if (text?.includes('Done.')) {
      const position = screen
        .getByText('Done.')
        .compareDocumentPosition(screen.getByText('Visit preview'));
      expect(position & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }
  },
);

it.each([
  [
    'device:claude-code-cli:claude-sonnet-5-5',
    'device:claude-code-cli:claude-opus-5-5',
    true,
    false,
  ],
  [
    'device:claude-code-cli:claude-sonnet-5-5',
    'device:codex-cli:gpt-6.1-sol',
    true,
    true,
  ],
  [
    'device:claude-code-cli:claude-sonnet-5-5',
    'device:codex-cli:gpt-6.1-sol',
    false,
    false,
  ],
  [
    'device:codex-cli:gpt-6.1-sol',
    'device:codex-cli:gpt-6.1-terra',
    true,
    false,
  ],
  [
    'crystal:google-vertex:gemini-4-argon',
    'crystal:google-vertex:gemini-4-carbon',
    true,
    false,
  ],
] as const)(
  'handles confirmation for a model switch from %s to %s with history=%s',
  async (from, to, hasHistory, confirmation) => {
    const user = userEvent.setup();
    const chat = value();
    const executionLocation = from.startsWith('device:') ? 'device' : 'crystal';
    render(
      <AgentChat.Provider
        value={{
          ...chat,
          state: {
            ...chat.state,
            turns: hasHistory
              ? [
                  {
                    turnId: 'previous-turn',
                    userText: 'Create a card',
                    attachmentCount: 0,
                    pending: false,
                    phase: 'completed',
                    timing: null,
                    items: [],
                    outcome: null,
                  },
                ]
              : [],
            selectedModelId: from,
            models: [
              {
                id: from,
                displayName: 'Current model',
                executionLocation,
                availability: 'available',
                vision: true,
              },
              {
                id: to,
                displayName: 'Next model',
                executionLocation,
                availability: 'available',
                vision: true,
              },
            ],
          },
        }}
      >
        <AgentChat.Composer />
      </AgentChat.Provider>,
    );
    const pick = async () => {
      await user.click(screen.getByRole('combobox', { name: 'AI model' }));
      await user.click(
        await screen.findByRole('option', { name: /^Next model/ }),
      );
    };
    await pick();
    if (confirmation) {
      expect(actions.selectModel).not.toHaveBeenCalled();
      const dialog = await screen.findByRole('dialog', {
        name: 'Switch to Next model?',
      });
      await user.click(
        within(dialog).getByRole('button', { name: 'Keep current' }),
      );
      expect(actions.selectModel).not.toHaveBeenCalled();
      await pick();
      const reopenedDialog = await screen.findByRole('dialog', {
        name: 'Switch to Next model?',
      });
      await user.click(
        within(reopenedDialog).getByRole('button', { name: 'Close' }),
      );
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(actions.selectModel).not.toHaveBeenCalled();
      await pick();
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', {
          name: 'Switch model',
        }),
      );
    } else {
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    expect(actions.selectModel).toHaveBeenCalledExactlyOnceWith(to);
  },
);

it('shows preview progress in chat and keeps project checks inside the disclosure', async () => {
  const chat = value();
  const user = userEvent.setup();
  const payloads: AgentSessionEventPayload[] = [
    { kind: 'turn.started', ordinal: 1 },
    {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'preview',
      name: 'code_project',
      subject: 'open_preview',
      count: 0,
    },
    {
      kind: 'tool.completed',
      toolCallId: 'preview',
      name: 'code_project',
      subject: 'open_preview:waiting:attempt-a',
      count: 0,
      changedIds: [],
      lint: null,
    },
    {
      kind: 'tool.started',
      step: 1,
      toolCallId: 'poll',
      name: 'code_project',
      subject: 'get',
      count: 0,
    },
  ];
  const content = () => {
    const timeline = foldAgentEvents(
      EMPTY_AGENT_TIMELINE,
      payloads.map((payload, index) => ({
        seq: index + 1,
        turnId: 'project-preview',
        sessionPath: [],
        createdAt: '2026-10-27T22:00:00.000Z',
        payload,
      })),
    );
    return (
      <AgentChat.Provider
        value={{
          ...chat,
          state: {
            ...chat.state,
            turns: buildAgentChatView({ timeline, pending: [] }),
          },
        }}
      >
        <AgentChat.Timeline />
      </AgentChat.Provider>
    );
  };
  const rendered = render(content());
  const work = screen.getByRole('group', { name: 'Work between messages' });
  expect(work.querySelector('summary')?.textContent).toBe(
    'Waiting for preview',
  );
  expect(work.hasAttribute('open')).toBe(false);
  expect(
    within(work)
      .getByRole('group', { name: 'Checking project' })
      .closest('details'),
  ).toBe(work);
  expect(
    screen.getByRole('status', { name: 'Current activity' }).textContent,
  ).toBe('Waiting for preview');

  payloads.push({
    kind: 'tool.completed',
    toolCallId: 'poll',
    name: 'code_project',
    subject: 'get:ready:attempt-a',
    count: 0,
    changedIds: [],
    lint: null,
  });
  rendered.rerender(content());
  await waitFor(
    () =>
      expect(work.querySelector('summary')?.textContent).toBe('Preview ready'),
    { timeout: 3_000 },
  );
  await user.click(work.querySelector('summary')!);
  expect(
    within(work).getByRole('group', { name: 'Checked project' }),
  ).toBeTruthy();
});

it.each([
  ['set_preview_command', 'Configuring preview'],
  ['register_preview_process', 'Connecting to preview'],
])('shows %s only in the tool details', async (subject, label) => {
  const chat = value();
  const user = userEvent.setup();
  const payloads: AgentSessionEventPayload[] = [
    { kind: 'turn.started', ordinal: 1 },
    {
      kind: 'tool.started',
      step: 0,
      toolCallId: 'setup',
      name: 'code_project',
      subject,
      count: 0,
    },
  ];
  const timeline = foldAgentEvents(
    EMPTY_AGENT_TIMELINE,
    payloads.map((payload, index) => ({
      seq: index + 1,
      turnId: 'project-setup',
      sessionPath: [],
      createdAt: '2026-10-27T22:00:00.000Z',
      payload,
    })),
  );
  render(
    <AgentChat.Provider
      value={{
        ...chat,
        state: {
          ...chat.state,
          turns: buildAgentChatView({ timeline, pending: [] }),
        },
      }}
    >
      <AgentChat.Timeline />
    </AgentChat.Provider>,
  );
  const work = screen.getByRole('group', { name: 'Work between messages' });
  const summary = work.querySelector('summary')!;
  expect(summary.textContent).toBe('Thinking…');
  expect(work.hasAttribute('open')).toBe(false);
  await user.click(summary);
  expect(within(work).getByRole('group', { name: label })).toBeTruthy();
});

it(
  'keeps an action card in the live activity and moves it below the completed reply',
  () => {
    const base = value();
    const event = (
      seq: number,
      payload: AgentSessionEventPayload,
      sessionPath: string[] = [],
    ): AgentSessionEvent => ({
      seq,
      payload,
      turnId: sessionPath.length ? 'child-turn' : 'ui-turn',
      sessionPath,
      createdAt: '2026-11-05T00:00:00Z',
    });
    const events = [
      event(1, { kind: 'turn.started', ordinal: 1 }),
      event(3, {
        kind: 'message.completed',
        step: 0,
        text: 'The hero is ready.',
      }),
      event(
        4,
        {
          kind: 'tool.started',
          step: 1,
          toolCallId: 'publish',
          name: 'show_in_chat',
          subject: null,
          count: 0,
        },
      ),
      event(
        5,
        {
          kind: 'artifact.available',
          toolCallId: 'publish',
          artifact: {
            kind: 'ui',
            component: 'action-card',
            id: 'ui:milestone',
            title: 'Visit preview',
            action: { type: 'open-browser', url: 'https://example.com' },
            references: [],
          },
        },
      ),
      event(6, {
        kind: 'message.completed',
        step: 1,
        text: 'The remaining sections are ready.',
      }),
    ];
    const renderTimeline = (events: AgentSessionEvent[]) => {
      const timeline = foldAgentEvents(EMPTY_AGENT_TIMELINE, events);
      const turns = buildAgentChatView({ timeline, pending: [] });
      return (
        <AgentChat.Provider
          value={{
            ...base,
            state: { ...base.state, turns, artifacts: timeline.artifacts },
          }}
        >
          <AgentChat.Timeline />
        </AgentChat.Provider>
      );
    };
    const { rerender } = render(renderTimeline(events));
    const card = screen.getByText('Visit preview');
    expect(screen.queryByText(/show_in_chat/)).toBeNull();
    const before = screen.getByText('The hero is ready.');
    const after = screen.getByText('The remaining sections are ready.');
    expect(card.closest('[aria-label="Agent activity"]')).not.toBeNull();
    expect(
      before.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      card.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    rerender(
      renderTimeline([
        ...events,
        event(
          7,
          {
            kind: 'tool.completed',
            toolCallId: 'publish',
            name: 'show_in_chat',
            subject: null,
            count: 0,
            changedIds: [],
            lint: null,
          },
          ),
        event(8, { kind: 'turn.completed' }),
      ]),
    );
    const moved = screen.getByText('Visit preview');
    const reply = screen.getByText('The remaining sections are ready.');
    expect(screen.queryByText(/show_in_chat/)).toBeNull();
    expect(moved.closest('[aria-label="Agent activity"]')).toBeNull();
    expect(
      reply.compareDocumentPosition(moved) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      screen.getAllByRole('button', { name: 'Show preview' }),
    ).toHaveLength(1);
  },
);
