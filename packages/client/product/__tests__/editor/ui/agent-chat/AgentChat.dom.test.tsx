import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AgentChatImageInspection } from '@/features/editor/ui/agent-chat/AgentChatImageInspection';
import type {
  AgentSessionEvent,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import {
  act,
  cleanup,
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
    const before = screen.getByRole('group', { name: 'Work between messages' });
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
    const groups = screen.getAllByRole('group', {
      name: 'Work between messages',
    });
    expect(groups).toHaveLength(2);
    expect(groups[0]).toBe(before);
    expect(
      user.compareDocumentPosition(groups[1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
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
      await user.click(
        screen.getByRole('button', { name: 'Select changed layers: Guidance' }),
      );
      expect(actions.selectLayers).toHaveBeenCalledWith(['layer-1']);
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
      ).toBe(terminal.kind === 'turn.completed' ? null : history);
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

  it('keeps independent expandable tool blocks between messages and advances only the current status', async () => {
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
      screen.getByRole('group', { name: 'Work between messages' }),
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

  it('keeps main messages outside the dotted activity history and shows only the latest live action', async () => {
    const user = userEvent.setup();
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
    const tools = within(history).getAllByRole('group', {
      name: 'Work between messages',
    });
    await user.click(tools[0]!.querySelector('summary')!);
    expect((tools[0] as HTMLDetailsElement).open).toBe(true);
    expect(
      within(history).getByRole('group', { name: 'Reading page' }),
    ).toBeTruthy();
    expect(history.querySelector('.activity-dot')).toBeTruthy();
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
    expect(
      screen.getByRole('button', { name: 'Add images or files' }),
    ).toBeTruthy();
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
    'shows %s at start and immediately previews the next tool without a Done suffix',
    async (first, firstLabel, second, secondLabel) => {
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
      const group = screen.getByRole('group', {
        name: 'Work between messages',
      });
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
      expect(group.querySelector('summary')?.textContent).toBe(
        firstLabel === 'Running command' ? 'Ran command' : firstLabel,
      );
      append({
        kind: 'tool.started',
        step: 0,
        toolCallId: 'second',
        name: second,
        subject: null,
        count: 0,
      });
      view.rerender(content());
      expect(screen.getByRole('group', { name: 'Work between messages' })).toBe(
        group,
      );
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
  it('uses the current native tool in the existing work group and freezes finished tool text', async () => {
    const chat = value();
    const user = userEvent.setup();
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
    await user.click(group.querySelector('summary')!);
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
    expect(screen.getByRole('status').textContent).toBe('Thinking…');
    expect(
      group.querySelector('summary .agent-chat-current-label')?.textContent,
    ).toBe('Thinking…');
    append({ kind: 'turn.completed' });
    view.rerender(content());
    expect(screen.queryByRole('status')).toBeNull();
    expect(document.querySelector('.agent-chat-current-label')).toBeNull();
  });

  it('lets the user toggle tool history while live work stays expanded until completion', async () => {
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
    const running: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1',
      userText: 'Make a hero',
      attachmentCount: 0,
      pending: false,
      phase: 'running',
      timing: null,
      outcome: null,

      items: [tool],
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
    await user.click(activity.querySelector('summary')!);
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
    expect(screen.getByText('stripe.com/pricing')).toBeTruthy();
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

  it('keeps failed image search visible in its collapsed activity label', () => {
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
    expect(
      screen.getByRole('link', { name: 'Pexels' }).closest('summary')
        ?.textContent,
    ).toBe('Searching images on Pexels (Failed)');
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
      screen.getAllByRole('group', { name: 'Work between messages' }),
    ).toHaveLength(2);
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
    'does not offer an image disclosure when its preview is unavailable, with detail %s',
    (detail) => {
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
              status: 'completed',
              statusLabel: null,
              detail,
              changedIds: [],
              lookAssetRefs: ['missing-image'],
              photoAttribution: null,
              subagents: [],
            }}
          />
        </AgentChat.Provider>,
      );
      const row = screen.getByRole('group', { name: 'Viewed an image' });
      expect(row.tagName).toBe('DIV');
      expect(row.querySelector('summary')).toBeNull();
      expect(row.querySelector('svg')).toBeNull();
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

  it('wires layer selection and only exposes undo for an undoable turn', async () => {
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
    await user.click(within(tool).getByText('Editing: Hero', { exact: true }));
    await user.click(
      screen.getByRole('button', {
        name: 'Select changed layers: Editing: Hero',
      }),
    );
    expect(actions.selectLayers).toHaveBeenCalledWith(['hero']);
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
    await user.click(screen.getByRole('button', { name: 'Undo turn' }));
    expect(actions.undoTurn).toHaveBeenCalledWith('t1');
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

  it('offers Try again and Undo turn side by side for one turn', async () => {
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
    const undo = screen.getByRole('button', { name: 'Undo turn' });
    expect(retry.parentElement).toBe(undo.parentElement);
    expect(
      retry.compareDocumentPosition(undo) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    await user.click(retry);
    expect(actions.retryTurn).toHaveBeenCalledWith('t1');
    await user.click(undo);
    expect(actions.undoTurn).toHaveBeenCalledWith('t1');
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
  expect(within(group).getByRole('group', { name: 'Guidance' })).toBeTruthy();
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
  expect(group.querySelector('summary')!.textContent).toBe('Guidance');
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
      name: 'Reading page (Failed)',
    });
    expect(group.closest('[aria-label="Work between messages"]')).toBeNull();
    await user.click(group.querySelector('summary')!);
    expect(screen.getByText('First failure')).toBeTruthy();
    await user.click(within(group).getByText('Reading: success'));
    expect(screen.getByText('Second result')).toBeTruthy();
    view.rerender(content([first, second, tool('third')]));
    const updated = screen.getByRole('group', {
      name: 'Reading page (Failed)',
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
        const thinking = screen.getAllByRole('status', {
          name: 'Current activity',
        });
        expect(thinking).toHaveLength(1);
        expect(thinking[0]!.textContent).toBe('Thinking…');
        expect(thinking[0]!.querySelector('a')).toBeNull();
      }
    },
  );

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
