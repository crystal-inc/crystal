import { useState } from 'react';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import {
  conversationToAiTask,
  type Conversation,
} from '@/features/conversations';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';
import type { LiveDraftStateV1 } from '@/features/live-draft';

const INITIAL_TASK: AiTask = {
  id: 'task-1',
  title: 'Untitled task',
  selectedModel: 'claude-sonnet',
  messages: [
    {
      id: 'message-user',
      role: 'user',
      content: 'Make the toolbar tighter',
    },
    {
      id: 'message-assistant',
      role: 'assistant',
      content: 'I adjusted the spacing.',
    },
  ],
};

const AVAILABLE_MODELS = [
  { id: 'claude-sonnet', displayName: 'Claude Sonnet' },
  { id: 'claude-opus', displayName: 'Claude Opus' },
  { id: 'gpt-5.6-terra', displayName: 'GPT-5.6 Terra' },
] as const;

function reopenedTask(input: {
  status: 'pending' | 'failed' | 'interrupted' | 'unknown';
  error?: string;
  lifecycle?: Conversation['lifecycle'];
}): AiTask {
  return conversationToAiTask({
    version: 1,
    id: 'reopened-chat',
    workspaceId: 'workspace-1',
    title: 'Reopened chat',
    selectedModel: 'claude-sonnet',
    createdAt: 1,
    lastActivityAt: 2,
    lifecycle: input.lifecycle ?? 'active',
    continuationReference: 'opaque-reference',
    turns: [
      {
        id: 'turn-1',
        status: input.status,
        createdAt: 2,
        entries: [
          {
            kind: 'user-message',
            id: 'message-1',
            createdAt: 2,
            text: 'Persisted prompt',
          },
        ],
        ...(input.error ? { error: input.error } : {}),
      },
    ],
  });
}

function Harness({
  draft,
  initialTask = INITIAL_TASK,
}: Readonly<{
  draft?: React.ComponentProps<typeof AiChatSpace>['draft'];
  initialTask?: AiTask;
}> = {}) {
  const [task, setTask] = useState<AiTask>(initialTask);
  const recordPrompt = (content: string) => {
    setTask((current) => ({
      ...current,
      messages: [
        ...current.messages,
        {
          id: `message-${current.messages.length + 1}`,
          role: 'user',
          content,
        },
      ],
    }));
    return true;
  };

  return (
    <AiChatSpace
      draft={draft}
      task={task}
      availableModels={AVAILABLE_MODELS}
      onSelectModel={(selectedModel) =>
        setTask((current) => ({ ...current, selectedModel }))
      }
      onPersistDraftPrompt={recordPrompt}
      onSubmitConversationPrompt={recordPrompt}
    />
  );
}

function HeaderHarness() {
  const [task, setTask] = useState<AiTask>(INITIAL_TASK);

  return (
    <AiChatHeader
      task={task}
      onRename={(title) => setTask((current) => ({ ...current, title }))}
      onDuplicate={() => undefined}
      onDelete={() => undefined}
    />
  );
}

afterEach(cleanup);

describe('AiChatSpace', () => {
  it('records the prompt and starts exactly one Frontier draft', async () => {
    const user = userEvent.setup();
    const start = vi.fn(() => true);
    const onPersistDraftPrompt = vi.fn();
    const onSubmitConversationPrompt = vi.fn();
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onPersistDraftPrompt={onPersistDraftPrompt}
        onSubmitConversationPrompt={onSubmitConversationPrompt}
        draft={{
          state: { kind: 'idle' },
          canStart: true,
          start,
          finish: () => undefined,
          cancel: () => undefined,
        }}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'A pricing page',
    );
    await user.click(screen.getByRole('button', { name: /send/i }));

    expect(onPersistDraftPrompt).toHaveBeenCalledOnce();
    expect(onPersistDraftPrompt).toHaveBeenCalledWith('A pricing page');
    expect(onSubmitConversationPrompt).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledWith('A pricing page', 'claude-sonnet');
    expect(onPersistDraftPrompt.mock.invocationCallOrder[0]).toBeLessThan(
      start.mock.invocationCallOrder[0]!,
    );
  });

  it('submits a text-chat prompt without starting or persisting a Frontier draft', async () => {
    const user = userEvent.setup();
    const onPersistDraftPrompt = vi.fn();
    const onSubmitConversationPrompt = vi.fn(() => true);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onPersistDraftPrompt={onPersistDraftPrompt}
        onSubmitConversationPrompt={onSubmitConversationPrompt}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Continue the discussion',
    );
    await user.click(screen.getByRole('button', { name: /send/i }));

    expect(onSubmitConversationPrompt).toHaveBeenCalledOnce();
    expect(onSubmitConversationPrompt).toHaveBeenCalledWith(
      'Continue the discussion',
    );
    expect(onPersistDraftPrompt).not.toHaveBeenCalled();
  });

  it('disables a second send while the accepted turn is nonterminal', async () => {
    const user = userEvent.setup();
    let finishSubmission!: () => void;
    const submissionPending = new Promise<boolean>((resolve) => {
      finishSubmission = () => resolve(true);
    });
    const onSubmitConversationPrompt = vi.fn(() => submissionPending);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onPersistDraftPrompt={vi.fn()}
        onSubmitConversationPrompt={onSubmitConversationPrompt}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });

    await user.type(input, 'Only one active turn');
    await user.click(send);

    expect(onSubmitConversationPrompt).toHaveBeenCalledOnce();
    expect(input.disabled).toBe(true);
    expect(send.disabled).toBe(true);
    await user.click(send);
    expect(onSubmitConversationPrompt).toHaveBeenCalledOnce();

    finishSubmission();
    await waitFor(() => expect(input.disabled).toBe(false));
  });

  it('does not persist or start when the shared draft is unavailable', async () => {
    const user = userEvent.setup();
    const gatewayRun = vi.fn((_prompt: string) => undefined);
    gatewayRun('already running');
    const start = vi.fn((_prompt: string, _model: string) => false);
    const onPersistDraftPrompt = vi.fn();
    const requestFrame = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation(() => 1);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onPersistDraftPrompt={onPersistDraftPrompt}
        onSubmitConversationPrompt={vi.fn()}
        draft={{
          // Another task owns the shared run even though this task projects idle.
          state: { kind: 'idle' },
          canStart: false,
          start: (prompt, model) => {
            const accepted = start(prompt, model);
            if (accepted) gatewayRun(prompt);
            return accepted;
          },
          finish: () => undefined,
          cancel: () => undefined,
        }}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });
    expect(send.disabled).toBe(true);
    await user.click(send);

    expect(start).not.toHaveBeenCalled();
    expect(gatewayRun).toHaveBeenCalledOnce();
    expect(onPersistDraftPrompt).not.toHaveBeenCalled();
    expect(input.value).toBe('');
    expect(input.disabled).toBe(true);
    expect(requestFrame).not.toHaveBeenCalled();
  });

  it('reports the planned sections and lets a running draft be cancelled', async () => {
    const user = userEvent.setup();
    const cancel = vi.fn();
    const drafting: LiveDraftStateV1 = {
      kind: 'drafting',
      slots: [
        { sectionId: 's1', intent: 'Hero', complete: true },
        { sectionId: 's2', intent: 'Pricing table', complete: false },
      ],
    };
    render(
      <Harness
        draft={{
          state: drafting,
          canStart: false,
          start: vi.fn(() => false),
          finish: vi.fn(),
          cancel,
        }}
      />,
    );

    const sections = screen.getByRole('list', { name: 'Planned sections' });
    expect(within(sections).getByText('Hero')).toBeTruthy();
    expect(within(sections).getByText('Pricing table')).toBeTruthy();
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Cancel draft' }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('offers only available models and changes the selection before work begins', async () => {
    const user = userEvent.setup();
    render(<Harness initialTask={{ ...INITIAL_TASK, messages: [] }} />);

    const modelSelect = screen.getByRole('combobox', { name: 'AI model' });
    expect(modelSelect.textContent).toContain('Claude Sonnet');
    expect(modelSelect.getAttribute('aria-disabled')).toBeNull();

    await user.click(modelSelect);
    expect(screen.queryByRole('option', { name: 'Claude Haiku' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'GPT-5.6 Terra' }));

    expect(modelSelect.textContent).toContain('GPT-5.6 Terra');
  });

  it('locks model selection after a message exists', () => {
    render(<Harness />);

    expect(
      screen
        .getByRole('combobox', { name: 'AI model' })
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('keeps a reopened nonterminal turn uncertain and disables another send', () => {
    render(<Harness initialTask={reopenedTask({ status: 'pending' })} />);

    expect(screen.getByRole('status').textContent).toBe(
      'Crystal could not confirm how this turn ended',
    );
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(true);
  });

  it.each([
    {
      name: 'failed',
      task: reopenedTask({
        status: 'failed',
        error: 'The agent could not complete this turn',
      }),
      message: 'The agent could not complete this turn',
      disabled: false,
    },
    {
      name: 'interrupted',
      task: reopenedTask({
        status: 'interrupted',
        error: 'The agent turn was interrupted',
      }),
      message: 'The agent turn was interrupted',
      disabled: false,
    },
    {
      name: 'unknown',
      task: reopenedTask({
        status: 'unknown',
        error: 'Crystal could not confirm how this turn ended',
      }),
      message: 'Crystal could not confirm how this turn ended',
      disabled: true,
    },
    {
      name: 'continuation unavailable',
      task: reopenedTask({
        status: 'failed',
        lifecycle: 'unavailable',
        error: 'The native conversation is unavailable',
      }),
      message: 'The native conversation is unavailable',
      disabled: true,
    },
  ])(
    'restores a $name turn without changing its retry truth',
    ({ task, message, disabled }) => {
      render(<Harness initialTask={task} />);

      expect(screen.getByRole('alert').textContent).toBe(message);
      expect(
        screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
          .disabled,
      ).toBe(disabled);
    },
  );

  it.each([
    {
      status: 'failed' as const,
      message: 'The agent could not complete this turn',
    },
    {
      status: 'interrupted' as const,
      message: 'The agent turn was interrupted',
    },
  ])(
    'keeps an earlier $status turn visible after a later successful turn',
    ({ status, message }) => {
      const task = conversationToAiTask({
        version: 1,
        id: 'reopened-chat',
        workspaceId: 'workspace-1',
        title: 'Reopened chat',
        selectedModel: 'claude-sonnet',
        createdAt: 1,
        lastActivityAt: 4,
        lifecycle: 'active',
        continuationReference: 'opaque-reference',
        turns: [
          {
            id: 'turn-1',
            status,
            createdAt: 2,
            entries: [
              {
                kind: 'user-message',
                id: 'message-1',
                createdAt: 2,
                text: 'Persisted prompt',
              },
            ],
            error: message,
          },
          {
            id: 'turn-2',
            status: 'completed',
            createdAt: 3,
            entries: [
              {
                kind: 'user-message',
                id: 'message-2',
                createdAt: 3,
                text: 'Retry safely',
              },
              {
                kind: 'assistant-message',
                id: 'message-3',
                createdAt: 4,
                parts: [
                  { kind: 'text', phase: 'final', text: 'Completed later' },
                ],
              },
            ],
          },
        ],
      });

      render(<Harness initialTask={task} />);

      const transcript = screen.getByRole('log', { name: 'Conversation' });
      const notice = within(transcript).getByRole('alert');
      expect(notice.textContent).toBe(message);
      expect(notice.previousElementSibling?.textContent).toBe(
        'Persisted prompt',
      );
      expect(notice.nextElementSibling?.textContent).toBe('Retry safely');
      expect(within(transcript).getByText('Completed later')).toBeTruthy();
      expect(
        screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
          .disabled,
      ).toBe(false);
    },
  );

  it('retains the selected model when the draft reports a provider failure', () => {
    render(
      <Harness
        initialTask={{ ...INITIAL_TASK, selectedModel: 'claude-opus' }}
        draft={{
          state: { kind: 'failed' },
          canStart: true,
          start: () => true,
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );

    expect(
      screen.getByRole('combobox', { name: 'AI model' }).textContent,
    ).toContain('Claude Opus');
  });

  it('forwards explicit acceptance for a ready draft', async () => {
    const user = userEvent.setup();
    const finish = vi.fn();
    const ready: LiveDraftStateV1 = {
      kind: 'ready',
      candidate: {
        kind: 'candidate',
        candidateId: 'cand-1',
        rootIds: ['root-1'],
        operations: [{ kind: 'insertNode' }],
        snapshot: { schemaVersion: 3 },
        resources: { schemaVersion: 1 },
      },
      projection: {
        runId: 'run-1',
        candidateId: 'cand-1',
        revision: 1,
        revisionDigest: `sha256:${'1'.repeat(64)}`,
      },
      committing: false,
    };

    render(
      <Harness
        draft={{
          state: ready,
          canStart: false,
          start: vi.fn(() => false),
          finish,
          cancel: vi.fn(),
        }}
      />,
    );

    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .disabled,
    ).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Keep draft' }));
    expect(finish).toHaveBeenCalledOnce();
  });

  it('is chat only when the build cannot run a draft', () => {
    render(<Harness />);

    expect(screen.queryByRole('region', { name: 'Draft progress' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
  });

  it.each([
    { kind: 'idle' } as const,
    { kind: 'failed' } as const,
    { kind: 'kept', rootIds: ['root-1'] } as const,
  ])('keeps submission enabled in $kind state', (state) => {
    render(
      <Harness
        draft={{
          state,
          canStart: true,
          start: () => true,
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );

    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .disabled,
    ).toBe(false);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(false);
  });

  it('presents the transcript without repeating titlebar task controls', () => {
    render(<Harness />);

    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();

    const transcript = screen.getByRole('log', { name: 'Conversation' });
    const userMessage = within(transcript).getByText(
      'Make the toolbar tighter',
    );
    const assistantMessage = within(transcript).getByText(
      'I adjusted the spacing.',
    );
    expect(
      userMessage
        .closest('[data-message-role]')
        ?.getAttribute('data-message-role'),
    ).toBe('user');
    expect(
      assistantMessage
        .closest('[data-message-role]')
        ?.getAttribute('data-message-role'),
    ).toBe('assistant');
    expect(
      userMessage.closest('[data-message-role]')?.classList.contains('ml-auto'),
    ).toBe(true);
    expect(
      assistantMessage
        .closest('[data-message-role]')
        ?.classList.contains('bg-app-control-hover'),
    ).toBe(false);
  });

  it('appends a submitted user message and clears the shared composer', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, 'Only local UI{Enter}');

    expect(
      within(screen.getByRole('log', { name: 'Conversation' })).getByText(
        'Only local UI',
      ),
    ).toBeTruthy();
    expect(input.value).toBe('');
  });

  it('submits safely when the browser does not provide scrollIntoView', async () => {
    const user = userEvent.setup();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 1;
    });

    try {
      render(<Harness />);
      const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Ask AI',
      });

      await user.type(input, 'Keep working{Enter}');

      expect(
        within(screen.getByRole('log', { name: 'Conversation' })).getByText(
          'Keep working',
        ),
      ).toBeTruthy();
      expect(input.value).toBe('');
    } finally {
      vi.restoreAllMocks();
      if (originalScrollIntoView) {
        HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
      }
    }
  });

  it('keeps the prompt editable and surfaces a persistence failure', async () => {
    const user = userEvent.setup();
    const start = vi.fn(() => true);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onPersistDraftPrompt={async () => {
          throw new Error('Conversation storage is unavailable');
        }}
        onSubmitConversationPrompt={vi.fn()}
        draft={{
          state: { kind: 'idle' },
          canStart: true,
          start,
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, 'Keep this prompt');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Conversation storage is unavailable',
    );
    expect(input.value).toBe('Keep this prompt');
    expect(input.disabled).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it('renames the task through the actions menu', async () => {
    const user = userEvent.setup();
    render(<HeaderHarness />);

    await user.click(
      screen.getByRole('button', { name: 'Actions for Untitled task' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

    const input = screen.getByRole('textbox', { name: 'Task name' });
    await user.clear(input);
    await user.type(input, 'Toolbar polish{Enter}');

    expect(
      screen.getByRole('heading', { level: 2, name: 'Toolbar polish' }),
    ).toBeTruthy();
  });
});
