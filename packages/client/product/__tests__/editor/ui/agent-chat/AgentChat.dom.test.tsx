import type {
  AgentSessionEvent,
  AgentSessionEventPayload,
} from '@repo/api-contracts';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentChat,
  type AgentChatContextValue,
} from '@/features/editor/ui/agent-chat';

import { buildAgentChatView } from '@/features/agent/domain/agentChatView';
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
  attachLink: vi.fn(),
  removeAttachment: vi.fn(),
  undoTurn: vi.fn(async () => {}),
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

describe('AgentChat compounds', () => {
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
        screen.getByText('I will create red text').closest('details'),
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
      expect(screen.getByText('Writing…')).toBeTruthy();
      await user.click(work.querySelector('summary')!);
      expect((work as HTMLDetailsElement).open).toBe(true);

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
        screen.getByText('I will create red text').closest('details'),
      ).toBe(history);
      expect(screen.getByText('Green and bold').closest('details')).toBe(
        terminal.kind === 'turn.completed' ? null : history,
      );
      await user.click(history.querySelector('summary')!);
      expect(history.open).toBe(true);
      expect(within(history).getByText('Actually green')).toBeTruthy();
      expect(within(history).getByText('And make it bold')).toBeTruthy();
      expect(within(history).getByText('1 attachment').parentElement).toBe(
        within(history).getByText('Actually green').parentElement,
      );
      expect(screen.queryByText('Draft response')).toBeNull();
      expect(screen.getByText('Green and bold')).toBeTruthy();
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
      review: null,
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
        .compareDocumentPosition(screen.getByText('After steering')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it('submits from the running composer and keeps stop available during acceptance', async () => {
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
      statusLabel: 'Done',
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
      review: null,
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
    expect(status.textContent).toBe('Editing: Hero…');
    expect(status.querySelector('.activity-dot')).toBeNull();
    expect(status.querySelector('.agent-chat-current-label')).toBeTruthy();
    const history = screen.getByRole('group', {
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(history.open).toBe(false);
    expect(
      history.querySelector('summary')?.querySelector('.activity-dot'),
    ).toBeNull();
    expect(
      history.compareDocumentPosition(message) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      status.compareDocumentPosition(message) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    await user.click(within(history).getByText('Working', { exact: true }));
    expect(history.open).toBe(true);
    expect(
      within(history).getByRole('group', { name: 'Reading page (Done)' }),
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
      review: null,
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
    ).toBe('Editing: Card…');
    view.rerender(
      renderTurn({
        ...base,
        phase: 'completed',
        items: [
          { ...tool, status: 'completed', statusLabel: 'Done' },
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
      screen.getByText('The card is ready.').closest('details'),
    ).toBeNull();
    const history = screen.getByRole('group', {
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(history.open).toBe(false);
    await user.click(within(history).getByText('Worked', { exact: true }));
    expect(
      history.compareDocumentPosition(screen.getByText('The card is ready.')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      within(history).getByRole('group', { name: 'Editing: Card (Done)' }),
    ).toBeTruthy();
  });
  it.each([
    ['warning', 'status'],
    ['error', 'alert'],
  ] as const)(
    'keeps a completed tool %s inside its collapsed history step',
    async (severity, role) => {
      const user = userEvent.setup();
      const chat = value();
      const tool = {
        kind: 'tool' as const,
        key: 'edit',
        name: 'edit',
        label: 'Editing: Hero',
        statusLabel: 'Done',
        status: 'completed' as const,
        detail: `Check: 1 ${severity}`,
        detailSeverity: severity,
        changedIds: [],
        lookAssetRefs: [],
        photoAttribution: null,
        subagents: [],
      };
      const turn: AgentChatContextValue['state']['turns'][number] = {
        turnId: 't1',
        userText: 'Create a hero',
        attachmentCount: 0,
        pending: false,
        phase: 'completed',
        timing: null,
        review: null,
        outcome: null,
        items: [tool],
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
      // No separate notice repeats the detail outside the collapsed history.
      expect(
        screen.queryByRole('button', { name: 'View activity' }),
      ).toBeNull();
      expect(
        screen
          .queryAllByRole(role)
          .filter((notice) => notice.closest('details') === null),
      ).toHaveLength(0);
      await user.click(within(activity).getByText('Worked', { exact: true }));
      const step = within(activity).getByRole('group', {
        name: 'Editing: Hero (Done)',
      });
      await user.click(
        within(step).getByText('Editing: Hero (Done)', { exact: true }),
      );
      expect(within(step).getByRole(role).textContent).toContain(tool.detail);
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
    expect(prompt.getAttribute('placeholder')).toBe(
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
      review: null,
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
      review: null,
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
  it('lets the user toggle live history while the current activity advances from reading to writing', async () => {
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
      review: null,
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
      name: 'Agent activity',
    }) as HTMLDetailsElement;
    expect(activity.open).toBe(false);
    expect(
      activity.querySelector('summary')?.getAttribute('aria-label'),
    ).toBeNull();
    const liveStatus = screen.getByRole('status', { name: 'Current activity' });
    expect(
      screen.getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Reading page…');
    await user.click(within(activity).getByText('Working', { exact: true }));
    expect(activity.open).toBe(true);
    expect(
      within(activity).getByText('Thinking', { exact: true }),
    ).toBeTruthy();
    const activeTool = within(activity).getByRole('group', {
      name: 'Reading page',
    });
    expect(activeTool.querySelector('summary')?.textContent).toBe(
      'Reading page',
    );
    expect(activeTool.className).toContain('text-title');
    expect(activeTool.className).toContain('text-app-label-muted');
    const doneTool = {
      ...tool,
      statusLabel: 'Done',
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
    expect(screen.getByRole('status', { name: 'Current activity' })).toBe(
      liveStatus,
    );
    expect(
      screen.getAllByRole('status', { name: 'Current activity' }),
    ).toHaveLength(1);
    expect(
      screen.getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Writing…');
    expect(
      within(activity).getByRole('group', { name: 'Reading page (Done)' }),
    ).toBeTruthy();
    const message = screen.getByText('I am building it.');
    expect(message.closest('details')).toBeNull();
    expect(message.parentElement?.querySelector('.activity-dot')).toBeNull();
    await user.click(within(activity).getByText('Working', { exact: true }));
    expect(activity.open).toBe(false);
    expect(
      screen.getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Writing…');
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
    expect(activity.open).toBe(false);
    expect(
      screen.queryByRole('status', { name: 'Current activity' }),
    ).toBeNull();
    await user.click(within(activity).getByText('Worked', { exact: true }));
    expect(activity.open).toBe(true);
    const done = within(activity).getByRole('group', {
      name: 'Reading page (Done)',
    });
    expect(done.querySelector('summary')?.textContent).toBe(
      'Reading page (Done)',
    );
    expect(within(activity).getByText('Writing', { exact: true })).toBeTruthy();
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
      review: null,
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
      scoreLabel: 'Score: 7.5/10',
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
      review: null,
      outcome: null,
      items: [
        {
          kind: 'tool',
          key: 'spawn',
          name: 'spawn_agents',
          label: 'Subagents',
          statusLabel: 'Done',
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
    expect(card.textContent).toContain('Score: 7.5/10');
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
        review: null,
        items: [
          {
            kind: 'tool',
            key: 'spawn',
            name: 'spawn_agents',
            label: 'Subagents',
            statusLabel: 'Done',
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
                scoreLabel: null,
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
  it('links the photographer and Pexels with safe external-link attributes', () => {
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
      statusLabel: 'Done',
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
      review: null,
      items: [
        base,
        {
          ...base,
          key: 'search',
          name: 'search_images',
          photoAttribution: null,
          label: 'Searching photos (Pexels)',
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
    const credit = screen.getByRole('link', { name: photo.credit });
    expect(credit.closest('details')).toBeNull();
    expect(credit.getAttribute('href')).toBe(photo.pageUrl);
    expect(credit.getAttribute('target')).toBe('_blank');
    expect(credit.getAttribute('rel')).toBe('noopener noreferrer');
    expect(
      screen.getByRole('link', { name: 'Pexels' }).getAttribute('href'),
    ).toBe('https://www.pexels.com/');
  });

  it('shows every photo credit from one edit', () => {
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
      statusLabel: 'Done',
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
      review: null,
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
        screen.getByRole('link', { name: photo.credit }).getAttribute('href'),
      ).toBe(photo.pageUrl);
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
      statusLabel: 'Done',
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
      review: null,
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
      review: null,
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
      within(log).getByText('Working on the card'),
      within(log).getByRole('status', { name: 'Current activity' }),
    ]) {
      expect(node.closest('[aria-busy="true"]')).toBeNull();
    }
    expect(
      within(log).getByRole('status', { name: 'Current activity' }).textContent,
    ).toBe('Editing: Card…');
  });

  it('renders a turn with a tool, nested child and review, without look screenshots', async () => {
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
          statusLabel: 'Done',
          status: 'completed',
          detail: 'Check: 1 warning',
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
          scoreLabel: 'Score: 8/10',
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
      review: {
        lines: ['Design score: 7.5/10'],
        scores: [{ label: 'Hierarchy', score: 8 }],
        fixes: [{ target: 'Hero', fix: 'More air.' }],
      },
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
      name: 'Editing: Hero · 2 layers (Done)',
    });
    await user.click(
      within(tool).getByText('Editing: Hero · 2 layers (Done)', {
        exact: true,
      }),
    );
    expect(within(tool).getByText('Check: 1 warning')).toBeTruthy();
    const child = within(activity).getByRole('group', {
      name: 'Agent 1 (Done)',
    });
    await user.click(
      within(child).getByText('Agent 1 (Done)', { exact: true }),
    );
    expect(screen.getByText('I added a card.')).toBeTruthy();
    expect(screen.getByText('Build a card')).toBeTruthy();
    expect(screen.getByText('Score: 8/10')).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Zoom to frame: Agent 1' }),
    );
    expect(actions.zoomToFrame).toHaveBeenCalledWith('f1');
    const review = screen.getByRole('region', { name: 'Design review' });
    expect(within(review).getByText('Design score: 7.5/10')).toBeTruthy();
    expect(within(review).getByText('Hero').parentElement?.textContent).toBe(
      'Hero: More air.',
    );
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
      review: null,
      items: [
        {
          kind: 'tool',
          key: 'tool:e',
          name: 'edit',
          photoAttribution: null,
          label: 'Editing: Hero',
          statusLabel: 'Done',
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
      name: 'Editing: Hero (Done)',
    });
    await user.click(
      within(tool).getByText('Editing: Hero (Done)', { exact: true }),
    );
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
      review: null,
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
      review: null,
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
      review: null,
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
