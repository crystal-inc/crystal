import { useState, type ComponentProps } from 'react';
import type { AiChatDraft } from '@/features/editor/ai-chat/useAiChatTasks';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import {
  conversationToAiTask,
  type Conversation,
} from '@/features/conversations';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';
import { useDesignApprovalMode } from '@/features/design-agent/ui/designApprovalMode';
import { useDesignAuthoringMode } from '@/features/design-agent/ui/designAuthoringMode';
import { renderWithDoc } from '../../_test-utils';
import {
  agentNode,
  runningAgentRun,
  terminalAgentRun,
  transcriptItemIds,
} from './_agentRunFixtures';
import { pickFiles as hostPickFiles } from '../../_setup/clientHost';

const INITIAL_TASK: AiTask = {
  id: 'task-1',
  title: 'Untitled task',
  selectedModel: 'claude-sonnet',
  messages: [
    {
      id: 'message-user',
      turnId: 'turn-initial',
      role: 'user',
      content: 'Make the toolbar tighter',
    },
    {
      id: 'message-assistant',
      turnId: 'turn-initial',
      role: 'assistant',
      content: 'I adjusted the spacing.',
    },
  ],
};

const AVAILABLE_MODELS = [
  {
    id: 'claude-sonnet',
    displayName: 'Claude Sonnet',
    executionLocation: 'crystal' as const,
    availability: 'available' as const,
    continuationFamily: 'claude',
  },
  {
    id: 'claude-opus',
    displayName: 'Claude Opus',
    executionLocation: 'crystal' as const,
    availability: 'available' as const,
    continuationFamily: 'claude',
  },
  {
    id: 'gpt-5.6-terra',
    displayName: 'GPT-5.6 Terra',
    executionLocation: 'crystal' as const,
    availability: 'available' as const,
    continuationFamily: 'codex',
  },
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
  initialTask = INITIAL_TASK,
}: Readonly<{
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
          turnId: `turn-${current.messages.length + 1}`,
          role: 'user',
          content,
        },
      ],
    }));
    return true;
  };

  return (
    <AiChatSpace
      task={task}
      availableModels={AVAILABLE_MODELS}
      onSelectModel={(selectedModel) =>
        setTask((current) => ({ ...current, selectedModel }))
      }
      onSendMessage={recordPrompt}
    />
  );
}

function PresentationHarness({
  agentRun,
}: Readonly<{
  agentRun: NonNullable<React.ComponentProps<typeof AiChatSpace>['agentRun']>;
}>) {
  const [showChat, setShowChat] = useState(true);
  return (
    <>
      <button type='button' onClick={() => setShowChat((current) => !current)}>
        {showChat ? 'Show Tokens' : 'Show AI chat'}
      </button>
      {showChat ? (
        <AiChatSpace
          task={{ ...INITIAL_TASK, messages: [] }}
          availableModels={AVAILABLE_MODELS}
          onSelectModel={vi.fn()}
          onSendMessage={vi.fn()}
          agentRun={agentRun}
        />
      ) : (
        <section aria-label='Tokens'>Tokens</section>
      )}
    </>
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

function AttachedDraftHarness({
  text,
  ...props
}: Pick<ComponentProps<typeof AiChatSpace>, 'onSendMessage'> & {
  text: string;
}) {
  const [draft, setDraft] = useState<AiChatDraft>({
    text,
    attachments: [
      {
        id: 'reference-1',
        path: '/tmp/reference.png',
        name: 'reference.png',
        kind: 'image',
      },
    ],
  });
  return (
    <AiChatSpace
      task={INITIAL_TASK}
      availableModels={AVAILABLE_MODELS}
      onSelectModel={vi.fn()}
      composerDraft={draft}
      onDraftChange={setDraft}
      {...props}
    />
  );
}

describe('AiChatSpace', () => {
  it('uses the shared picker for native attachment references', async () => {
    const user = userEvent.setup();
    hostPickFiles.mockResolvedValueOnce({
      status: 'selected',
      files: [
        {
          name: 'brief.md',
          localReference: {
            path: '/Users/example/brief.md',
            name: 'brief.md',
          },
          toFile: async () => new File(['brief'], 'brief.md'),
        },
      ],
    });
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Add attachments' }));

    await waitFor(() => expect(screen.getByText('brief.md')).toBeTruthy());
    expect(hostPickFiles).toHaveBeenCalledWith({ selection: 'multiple' });
  });

  it('explains unsupported attachments and preserves the draft until the user removes them', async () => {
    const send = vi.fn(() => true);
    const { user } = await renderWithDoc(
      <AttachedDraftHarness
        text='Use the attached reference'
        onSendMessage={send}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(true);
    expect(
      document.getElementById(input.getAttribute('aria-describedby') ?? '')
        ?.textContent,
    ).toBe(
      'Załączników nie można jeszcze wysyłać w tym czacie. Usuń je, aby wysłać wiadomość.',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.click(input);
    await user.keyboard('{Enter}');
    expect(send).not.toHaveBeenCalled();
    expect(input.value).toBe('Use the attached reference');
    await user.click(
      screen.getByRole('button', { name: 'Remove reference.png' }),
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(false);
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledExactlyOnceWith('Use the attached reference');
  });

  it.each([true, false])(
    'accepts typing and send with production cancel and directInput=%s',
    async (directInput) => {
      const cancel = vi.fn();
      const sendMessage = vi.fn(() => true);
      const { user } = await renderWithDoc(
        <AiChatSpace
          task={INITIAL_TASK}
          availableModels={AVAILABLE_MODELS}
          onSelectModel={vi.fn()}
          onSendMessage={sendMessage}
          agentRun={{
            ...runningAgentRun('root', {
              root: agentNode({
                id: 'root',
                parentId: null,
                label: 'Root',
                directInput,
              }),
            }),
            cancel,
          }}
        />,
      );
      const input = screen.getByRole('textbox', { name: 'Ask AI' });
      await user.type(input, 'Keep the sidebar');
      await user.click(screen.getByRole('button', { name: 'Send' }));
      expect(sendMessage).toHaveBeenCalledWith('Keep the sidebar');
      expect(cancel).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: 'Stop generation' }));
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it('stops only the selected capable child through its activity menu', async () => {
    const stop = vi.fn();
    const cancel = vi.fn();
    const { user } = await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={{
          ...runningAgentRun(
            'root',
            {
              root: agentNode({ id: 'root', parentId: null, label: 'Root' }),
              child: agentNode({
                id: 'child',
                parentId: 'root',
                label: 'Header worker',
              }),
              sibling: agentNode({
                id: 'sibling',
                parentId: 'root',
                label: 'Footer worker',
                targetedStop: false,
              }),
            },
            { stop },
          ),
          cancel,
        }}
      />,
    );
    expect(
      screen.queryByRole('button', { name: 'Actions for Footer worker' }),
    ).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Actions for Header worker' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Stop Header worker' }),
    );
    expect(stop).toHaveBeenCalledExactlyOnceWith('child');
    expect(cancel).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Open Footer worker' }),
    ).toBeTruthy();
  });

  it('keeps native canvas work headless in the running conversation', async () => {
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={runningAgentRun('root-native-canvas', {
          'root-native-canvas': agentNode({
            id: 'root-native-canvas',
            parentId: null,
            label: 'Root',
          }),
        })}
      />,
    );

    expect(screen.queryByText('Editing canvas')).toBeNull();
  });

  it('delegates prompt submission only to the durable conversation owner', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn(() => true);
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'A pricing page',
    );
    await user.click(screen.getByRole('button', { name: /send/i }));

    expect(onSendMessage).toHaveBeenCalledOnce();
    expect(onSendMessage).toHaveBeenCalledWith('A pricing page');
  });

  it('deduplicates durable and native prompt projections while rendering progressive lanes', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn(() => true);
    const view = await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'One durable canvas prompt',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSendMessage).toHaveBeenCalledOnce();
    expect(onSendMessage).toHaveBeenCalledWith('One durable canvas prompt');

    view.rerender(
      <AiChatSpace
        task={{
          ...INITIAL_TASK,
          messages: [
            {
              id: 'durable-canvas-prompt',
              turnId: 'turn-integrated',
              role: 'user',
              content: 'One durable canvas prompt',
            },
          ],
        }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
        agentRun={{
          state: {
            kind: 'running',
            projection: {
              runId: 'run-integrated',
              rootNodeId: 'root-integrated',
              diagnostics: [],
              nodes: {
                'root-integrated': {
                  id: 'root-integrated',
                  parentId: null,
                  label: 'Root',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: false },
                  transcript: [
                    {
                      kind: 'message',
                      id: 'native-prompt-echo',
                      role: 'user',
                      content: 'One durable canvas prompt',
                    },
                    {
                      kind: 'message',
                      id: 'native-root-delta',
                      role: 'assistant',
                      content: 'I delegated the canvas work.',
                    },
                    {
                      kind: 'delegation',
                      id: 'native-delegation',
                      childNodeIds: ['canvas-child'],
                      label: 'Delegated work',
                      status: 'in-progress',
                    },
                  ],
                  transcriptTurnIdByItemId: {
                    'native-prompt-echo': 'turn-integrated',
                    'native-root-delta': 'turn-integrated',
                    'native-delegation': 'turn-integrated',
                  },
                },
                'canvas-child': {
                  id: 'canvas-child',
                  parentId: 'root-integrated',
                  label: 'Canvas child',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: true },
                  transcript: [],
                  transcriptTurnIdByItemId: {},
                },
              },
            },
          },
          reset: vi.fn(),
        }}
      />,
    );

    const transcript = screen.getByRole('log', { name: 'Conversation' });
    expect(
      within(transcript).getAllByText('One durable canvas prompt'),
    ).toHaveLength(1);
    expect(
      within(transcript).getByText('I delegated the canvas work.'),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Open Canvas child' }),
    ).toBeTruthy();
  });

  it('submits a text-chat prompt through the same durable owner', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn(() => true);
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'Continue the discussion',
    );
    await user.click(screen.getByRole('button', { name: /send/i }));

    expect(onSendMessage).toHaveBeenCalledOnce();
    expect(onSendMessage).toHaveBeenCalledWith('Continue the discussion');
  });

  it('unlocks active root input before the accepted turn is terminal', async () => {
    const user = userEvent.setup();
    let failInitialSubmission!: (error: Error) => void;
    const initialSubmissionPending = new Promise<boolean>(
      (_resolve, reject) => {
        failInitialSubmission = reject;
      },
    );
    let finishActiveSubmission!: () => void;
    const activeSubmissionPending = new Promise<boolean>((resolve) => {
      finishActiveSubmission = () => resolve(true);
    });
    const onSendMessage = vi
      .fn()
      .mockImplementationOnce(() => initialSubmissionPending)
      .mockImplementationOnce(() => activeSubmissionPending);
    const view = await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });

    await user.type(input, 'Start one active turn');
    await user.click(send);

    expect(onSendMessage).toHaveBeenCalledOnce();
    expect(input.disabled).toBe(false);
    expect(send.disabled).toBe(true);

    view.rerender(
      <AiChatSpace
        task={{ ...INITIAL_TASK, conversationCanSubmit: false }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
        agentRun={runningAgentRun('root-steerable', {
          'root-steerable': agentNode({
            id: 'root-steerable',
            parentId: null,
            label: 'Root',
            directInput: true,
          }),
        })}
      />,
    );

    expect(input.disabled).toBe(false);
    expect(send.disabled).toBe(true);
    await user.type(input, 'Steer the active root');
    expect(send.disabled).toBe(false);
    await user.click(send);
    expect(onSendMessage).toHaveBeenCalledTimes(2);
    expect(onSendMessage).toHaveBeenLastCalledWith('Steer the active root');
    expect(input.disabled).toBe(false);
    expect(send.disabled).toBe(true);

    failInitialSubmission(new Error('Stale initial persistence failure'));
    await initialSubmissionPending.catch(() => undefined);
    await Promise.resolve();
    expect(screen.queryByText('Stale initial persistence failure')).toBeNull();
    expect(input.value).toBe('');
    expect(input.disabled).toBe(false);

    finishActiveSubmission();
    await waitFor(() => expect(input.disabled).toBe(false));
  });

  it('sends another message to an active root that advertises direct input', async () => {
    const user = userEvent.setup();
    const sendMessage = vi.fn(() => true);
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, conversationCanSubmit: false }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={sendMessage}
        agentRun={runningAgentRun('root-steerable', {
          'root-steerable': agentNode({
            id: 'root-steerable',
            parentId: null,
            label: 'Root',
            directInput: true,
          }),
        })}
      />,
    );

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });
    expect(input.disabled).toBe(false);
    expect(send.disabled).toBe(true);

    await user.type(input, 'First fix the tests');
    expect(send.disabled).toBe(false);
    await user.click(send);

    expect(sendMessage).toHaveBeenCalledOnce();
    expect(sendMessage).toHaveBeenCalledWith('First fix the tests');
  });

  it('records another durable prompt while the conversation is active', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn(() => true);
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });
    await user.type(input, 'Record this request');
    expect(send.disabled).toBe(false);
    await user.click(send);

    expect(onSendMessage).toHaveBeenCalledWith('Record this request');
    expect(input.value).toBe('');
    expect(input.disabled).toBe(false);
  });

  it('offers only available models and changes the selection before work begins', async () => {
    const user = userEvent.setup();
    await renderWithDoc(
      <Harness initialTask={{ ...INITIAL_TASK, messages: [] }} />,
    );

    const modelSelect = screen.getByRole('combobox', { name: 'AI model' });
    expect(modelSelect.textContent).toContain('Claude Sonnet');
    expect(modelSelect.getAttribute('aria-disabled')).toBeNull();

    await user.click(modelSelect);
    expect(
      screen
        .getByRole('listbox')
        .querySelector('[data-floating-container][data-tone="inverted"]'),
    ).not.toBeNull();
    expect(screen.queryByRole('option', { name: 'Claude Haiku' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'GPT-5.6 Terra' }));

    expect(modelSelect.textContent).toContain('GPT-5.6 Terra');
  });

  it('places the plain model control immediately before Send inside the composer', async () => {
    await renderWithDoc(
      <Harness initialTask={{ ...INITIAL_TASK, messages: [] }} />,
    );

    const composer = screen.getByRole('region', { name: 'AI prompt' });
    const actions = within(composer).getByRole('group', {
      name: 'Composer actions',
    });
    const modelSelect = within(composer).getByRole('combobox', {
      name: 'AI model',
    });
    const send = within(composer).getByRole('button', { name: 'Send' });

    expect(actions.children[0]?.contains(modelSelect)).toBe(true);
    expect(actions.children[1]).toBe(send);
    expect(
      screen.getByRole('combobox', { name: 'Design approval mode' }),
    ).toBeTruthy();
    expect(modelSelect.style.background).toBe('transparent');
    expect(modelSelect.classList.contains('rounded-md')).toBe(false);
    expect(modelSelect.classList.contains('text-app-label-muted')).toBe(true);
    expect(
      modelSelect
        .querySelector('svg')
        ?.classList.contains('text-app-label-muted'),
    ).toBe(true);
  });

  it('lets the user choose authoring and approval for the next request while an agent is running', async () => {
    useDesignAuthoringMode.setState({ preferred: 'AUTO' });
    useDesignApprovalMode.setState({ preferred: 'accept', runs: {} });
    const { user } = await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={runningAgentRun('root', {
          root: agentNode({ id: 'root', parentId: null, label: 'Root' }),
        })}
      />,
    );

    const authoring = screen.getByRole('combobox', {
      name: 'Design authoring mode',
    });
    const approval = screen.getByRole('combobox', {
      name: 'Design approval mode',
    });
    expect(authoring.getAttribute('aria-disabled')).toBeNull();
    expect(approval.getAttribute('aria-disabled')).toBeNull();
    await user.click(authoring);
    await user.click(screen.getByRole('option', { name: 'One design author' }));
    await user.click(approval);
    await user.click(screen.getByRole('option', { name: 'Full' }));
    expect(useDesignAuthoringMode.getState().preferred).toBe('SINGLE');
    expect(useDesignApprovalMode.getState().preferred).toBe('full');
    useDesignAuthoringMode.setState({ preferred: 'AUTO' });
    useDesignApprovalMode.setState({ preferred: 'accept', runs: {} });
  });

  it('changes the selected model after a message exists', async () => {
    const user = userEvent.setup();
    await renderWithDoc(<Harness />);

    const modelSelect = screen.getByRole('combobox', { name: 'AI model' });
    expect(modelSelect.getAttribute('aria-disabled')).toBeNull();
    await user.click(modelSelect);
    await user.click(screen.getByRole('option', { name: 'Claude Opus' }));
    expect(modelSelect.textContent).toContain('Claude Opus');
  });

  it('keeps a reopened nonterminal turn uncertain and disables another send', async () => {
    await renderWithDoc(
      <Harness initialTask={reopenedTask({ status: 'pending' })} />,
    );

    expect(screen.getByRole('status').textContent).toBe(
      'Nie udało się potwierdzić, jak zakończyła się ta odpowiedź.',
    );
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .disabled,
    ).toBe(false);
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
      message: 'Agent nie ukończył tej odpowiedzi.',
      role: 'alert',
      disabled: false,
    },
    {
      name: 'unknown',
      task: reopenedTask({
        status: 'unknown',
        error: 'Crystal could not confirm how this turn ended',
      }),
      message: 'Nie udało się potwierdzić, jak zakończyła się ta odpowiedź.',
      role: 'status',
      disabled: true,
    },
    {
      name: 'continuation unavailable',
      task: reopenedTask({
        status: 'failed',
        lifecycle: 'unavailable',
        error: 'The native conversation is unavailable',
      }),
      message: 'Tej rozmowy nie można już kontynuować u tego dostawcy.',
      role: 'alert',
      disabled: true,
    },
  ])(
    'restores a $name turn without changing its retry truth',
    async ({ task, message, role }) => {
      await renderWithDoc(<Harness initialTask={task} />);

      expect(screen.getByRole(role).textContent).toContain(message);
      expect(
        screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
          .disabled,
      ).toBe(false);
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Send' })
          .disabled,
      ).toBe(true);
    },
  );

  it.each([false, true])(
    'places the failure notice below the stopped timer and any streamed answer (answer: %s)',
    async (hasAnswer) => {
      const task = reopenedTask({
        status: 'failed',
        error: 'The agent could not complete this turn',
      });
      const root = agentNode({
        id: 'root',
        parentId: null,
        label: 'Root',
        status: 'failed',
        transcript: hasAnswer
          ? [
              {
                kind: 'message',
                id: 'streamed-answer',
                role: 'assistant',
                content: 'The design request could not be completed.',
              },
            ]
          : [],
        transcriptTurnIdByItemId: { 'streamed-answer': 'turn-1' },
      });
      const run = terminalAgentRun('root', { root });
      await renderWithDoc(
        <AiChatSpace
          task={task}
          availableModels={AVAILABLE_MODELS}
          onSelectModel={vi.fn()}
          onSendMessage={vi.fn()}
          agentRun={{
            ...run,
            state: {
              ...run.state,
              outcome: 'failed',
              timing: { startedAt: 0, endedAt: 108000 },
            },
          }}
        />,
      );
      const notice = screen.getByRole('alert');
      expect(
        screen.getByRole('timer').compareDocumentPosition(notice) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      if (hasAnswer) {
        expect(
          screen
            .getByText('The design request could not be completed.')
            .compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }
    },
  );

  it('suppresses the generic interrupted-turn notice without disabling the input', async () => {
    await renderWithDoc(
      <Harness
        initialTask={reopenedTask({
          status: 'interrupted',
          error: 'The agent turn was interrupted',
        })}
      />,
    );

    expect(screen.queryByText('The agent turn was interrupted')).toBeNull();
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .disabled,
    ).toBe(false);
  });

  it('keeps a specific interrupted-turn error visible', async () => {
    await renderWithDoc(
      <Harness
        initialTask={reopenedTask({
          status: 'interrupted',
          error: 'The provider connection closed unexpectedly',
        })}
      />,
    );

    // A specific stored cause is kept verbatim; an interruption is a warning.
    expect(screen.getByRole('status').textContent).toContain(
      'The provider connection closed unexpectedly',
    );
  });

  it.each([
    {
      status: 'failed' as const,
      message: 'The agent could not complete this turn',
      shown: 'Agent nie ukończył tej odpowiedzi.',
    },
  ])(
    'keeps an earlier $status turn visible after a later successful turn',
    async ({ status, message, shown }) => {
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

      await renderWithDoc(<Harness initialTask={task} />);

      const transcript = screen.getByRole('log', { name: 'Conversation' });
      const notice = within(transcript).getByRole('alert');
      // An earlier turn is history: no retry on it.
      expect(notice.textContent).toBe(shown);
      expect(
        notice.closest('[data-conversation-status]')?.previousElementSibling
          ?.textContent,
      ).toBe('Persisted prompt');
      expect(
        notice.compareDocumentPosition(
          within(transcript).getByText('Retry safely'),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(within(transcript).getByText('Completed later')).toBeTruthy();
      expect(
        screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
          .disabled,
      ).toBe(false);
    },
  );

  it('retains the selected model while the chat is idle', async () => {
    await renderWithDoc(
      <Harness
        initialTask={{ ...INITIAL_TASK, selectedModel: 'claude-opus' }}
      />,
    );

    expect(
      screen.getByRole('combobox', { name: 'AI model' }).textContent,
    ).toContain('Claude Opus');
  });

  it('shows an old backend conversation without letting its saved model continue through another offer', async () => {
    await renderWithDoc(
      <Harness
        initialTask={{ ...INITIAL_TASK, selectedModel: 'gpt-5.6-luna' }}
      />,
    );

    expect(screen.getByText('Make the toolbar tighter')).toBeTruthy();
    expect(screen.getByText('I adjusted the spacing.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(
      'Rozpocznij nową rozmowę',
    );
    await userEvent
      .setup()
      .type(screen.getByRole('textbox', { name: 'Ask AI' }), 'Continue');
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(true);
  });

  it('is chat only and exposes no draft progress region', async () => {
    await renderWithDoc(<Harness />);

    expect(screen.queryByRole('region', { name: 'Draft progress' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
  });

  it('presents the transcript without repeating titlebar task controls', async () => {
    await renderWithDoc(<Harness />);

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
    expect(userMessage.classList.contains('bg-[var(--panel-input-bg)]')).toBe(
      true,
    );
    expect(
      userMessage
        .closest('[data-message-role]')
        ?.classList.contains('bg-app-control-hover'),
    ).toBe(false);
    expect(userMessage.classList.contains('rounded-[12px]')).toBe(true);
    expect(
      userMessage
        .closest('[data-message-role]')
        ?.classList.contains('rounded-[10px]'),
    ).toBe(false);
    expect(
      userMessage
        .closest('[data-message-role]')
        ?.classList.contains('rounded-br-md'),
    ).toBe(false);
    expect(
      assistantMessage
        .closest('[data-message-role]')
        ?.classList.contains('bg-app-control-hover'),
    ).toBe(false);
    for (const message of [userMessage, assistantMessage]) {
      const container = message.closest('[data-message-role]');
      expect(container?.classList.contains('text-title')).toBe(true);
      expect(container?.classList.contains('leading-6')).toBe(true);
    }
  });

  it('overlays the native root transcript without hiding durable conversation messages', async () => {
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={{
          state: {
            kind: 'running',
            projection: {
              runId: 'run-1',
              rootNodeId: 'root-1',
              diagnostics: [],
              nodes: {
                'root-1': {
                  id: 'root-1',
                  parentId: null,
                  label: 'Root',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: false },
                  transcript: [
                    {
                      kind: 'message',
                      id: 'streamed-answer',
                      role: 'assistant',
                      content: 'I am working on the next turn.',
                    },
                  ],
                  transcriptTurnIdByItemId: {
                    'streamed-answer': 'turn-next',
                  },
                },
              },
            },
          },
          reset: vi.fn(),
        }}
      />,
    );

    const transcript = screen.getByRole('log', { name: 'Conversation' });
    expect(
      within(transcript).getByText('Make the toolbar tighter'),
    ).toBeTruthy();
    expect(
      within(transcript).getByText('I adjusted the spacing.'),
    ).toBeTruthy();
    expect(
      within(transcript).getByText('I am working on the next turn.'),
    ).toBeTruthy();
  });

  it('presents a provider delegation with the shared timer and one shared agent table', async () => {
    const startedAt = Date.now();
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={{
          state: {
            kind: 'running',
            timing: { startedAt },
            projection: {
              runId: 'run-provider-ui',
              rootNodeId: 'root-provider-ui',
              diagnostics: [],
              nodes: {
                'root-provider-ui': agentNode({
                  id: 'root-provider-ui',
                  parentId: null,
                  label: 'Root',
                  transcript: [
                    {
                      kind: 'delegation',
                      id: 'provider-delegation',
                      childNodeIds: ['layout-agent', 'content-agent'],
                      label: 'Building the interface',
                      status: 'in-progress',
                    },
                  ],
                }),
                'layout-agent': agentNode({
                  id: 'layout-agent',
                  parentId: 'root-provider-ui',
                  label: 'Layout agent',
                }),
                'content-agent': agentNode({
                  id: 'content-agent',
                  parentId: 'root-provider-ui',
                  label: 'Content agent',
                  status: 'completed',
                  targetedStop: false,
                }),
              },
            },
          },
          reset: vi.fn(),
          cancel: vi.fn(),
          stop: vi.fn(),
        }}
      />,
    );

    const timer = screen.getByRole('timer');
    expect(timer.textContent).toMatch(/^Working for \d+s$/);
    expect(timer.className).not.toMatch(/-mb-/);
    expect(timer.classList.contains('text-title')).toBe(true);
    expect(timer.classList.contains('leading-6')).toBe(true);
    const activity = screen.getByRole('status', {
      name: '1 agent working',
    });
    expect(within(activity).getByText('Layout agent')).toBeTruthy();
    expect(within(activity).getByText('Content agent')).toBeTruthy();
    expect(within(activity).getByRole('img', { name: 'Working' })).toBeTruthy();
    expect(within(activity).getByRole('img', { name: 'Done' })).toBeTruthy();
    expect(screen.queryByText('In progress')).toBeNull();
    expect(
      activity.closest('[data-transcript-item-kind="delegation"]')?.classList,
    ).not.toContain('border');
  });

  it('surfaces current canvas-child progress in root and keeps the full transcript navigable', async () => {
    const user = userEvent.setup();
    const childTranscript = [
      {
        kind: 'message' as const,
        id: 'canvas-child-message',
        role: 'assistant' as const,
        content: 'Building the hero section',
      },
      {
        kind: 'activity' as const,
        id: 'canvas-child-activity',
        label: 'Adding title cards',
        status: 'in-progress' as const,
        rootProgress: true as const,
      },
    ];
    const view = await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={runningAgentRun('root-canvas-progress', {
          'root-canvas-progress': agentNode({
            id: 'root-canvas-progress',
            parentId: null,
            label: 'Root',
            transcript: [
              {
                kind: 'delegation',
                id: 'canvas-progress-delegation',
                childNodeIds: ['canvas-progress-child'],
                label: 'Canvas work',
                status: 'in-progress',
              },
            ],
          }),
          'canvas-progress-child': agentNode({
            id: 'canvas-progress-child',
            parentId: 'root-canvas-progress',
            label: 'Canvas child',
            transcript: childTranscript,
          }),
        })}
      />,
    );

    const rootTranscript = screen.getByRole('log', { name: 'Conversation' });
    expect(within(rootTranscript).getByText('Adding title cards')).toBeTruthy();
    expect(
      within(rootTranscript).queryByText('Building the hero section'),
    ).toBeNull();

    await user.click(
      within(rootTranscript).getByRole('button', {
        name: 'Open Canvas child',
      }),
    );
    expect(
      within(rootTranscript).getByText('Building the hero section'),
    ).toBeTruthy();
    expect(within(rootTranscript).getByText('Adding title cards')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back to Root' }));
    view.rerender(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={runningAgentRun('root-canvas-progress', {
          'root-canvas-progress': agentNode({
            id: 'root-canvas-progress',
            parentId: null,
            label: 'Root',
            transcript: [
              {
                kind: 'delegation',
                id: 'canvas-progress-delegation',
                childNodeIds: ['canvas-progress-child'],
                label: 'Canvas work',
                status: 'in-progress',
              },
            ],
          }),
          'canvas-progress-child': agentNode({
            id: 'canvas-progress-child',
            parentId: 'root-canvas-progress',
            label: 'Canvas child',
            transcript: [
              {
                kind: 'activity',
                id: 'canvas-child-activity',
                label: 'Adding title cards',
                status: 'completed',
                rootProgress: true,
              },
              {
                kind: 'message',
                id: 'canvas-child-later-message',
                role: 'assistant',
                content: 'Polishing the final rail',
              },
            ],
          }),
        })}
      />,
    );

    expect(
      within(rootTranscript).getByText('Polishing the final rail'),
    ).toBeTruthy();
    expect(within(rootTranscript).queryByText('Adding title cards')).toBeNull();
  });

  it('shows an active child missing from delegation without duplicating declared children', async () => {
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={runningAgentRun('root-fallback', {
          'root-fallback': agentNode({
            id: 'root-fallback',
            parentId: null,
            label: 'Root',
            transcript: [
              {
                kind: 'delegation',
                id: 'declared-delegation',
                childNodeIds: ['declared-child'],
                label: 'Declared work',
                status: 'in-progress',
              },
            ],
          }),
          'declared-child': agentNode({
            id: 'declared-child',
            parentId: 'root-fallback',
            label: 'Declared child',
          }),
          'undeclared-child': agentNode({
            id: 'undeclared-child',
            parentId: 'root-fallback',
            label: 'Undeclared child',
          }),
          'finished-undeclared-child': agentNode({
            id: 'finished-undeclared-child',
            parentId: 'root-fallback',
            label: 'Finished undeclared child',
            status: 'completed',
            targetedStop: false,
          }),
        })}
      />,
    );

    expect(
      screen.getAllByRole('button', { name: 'Open Declared child' }),
    ).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'Open Undeclared child' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: 'Open Finished undeclared child',
      }),
    ).toBeNull();
  });

  it('renders only in-progress provider activity and hides internal diagnostics', async () => {
    const command = `Command: /bin/zsh -lc "sed -n '1,240p' '/Users/example/very/long/path/SKILL.md'"`;
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={{
          state: {
            kind: 'running',
            projection: {
              runId: 'run-compact-activity',
              rootNodeId: 'root-compact-activity',
              diagnostics: [
                {
                  level: 'info',
                  code: 'codex.unknown-notification',
                  message: 'Codex sent an unsupported App Server notification.',
                },
                {
                  level: 'warning',
                  code: 'provider.warning',
                  message: 'The provider connection was briefly interrupted.',
                },
              ],
              nodes: {
                'root-compact-activity': agentNode({
                  id: 'root-compact-activity',
                  parentId: null,
                  label: 'Root',
                  transcript: [
                    {
                      kind: 'activity',
                      id: 'reasoning-activity',
                      label: 'Reasoning',
                      status: 'in-progress',
                    },
                    {
                      kind: 'activity',
                      id: 'command-activity',
                      label: command,
                      status: 'completed',
                    },
                    {
                      kind: 'activity',
                      id: 'failed-activity',
                      label: 'Tool failed',
                      status: 'failed',
                    },
                  ],
                }),
              },
            },
          },
          reset: vi.fn(),
          cancel: vi.fn(),
          stop: vi.fn(),
        }}
      />,
    );

    const activityRows = screen
      .getByRole('log', { name: 'Conversation' })
      .querySelectorAll('[data-transcript-item-kind="activity"]');
    expect(activityRows).toHaveLength(1);
    for (const row of activityRows) {
      expect(row.classList).not.toContain('bg-app-control-hover');
      expect(row.className).not.toMatch(/rounded/);
      expect(row.classList).toContain('text-app-label-muted');
      expect(row.classList).toContain('min-h-6');
      expect(row.className).not.toMatch(/-mt-/);
      expect(row.classList).toContain('gap-3');
    }
    expect(screen.getByText('Reasoning')).toBeTruthy();
    expect(screen.queryByText(command)).toBeNull();
    expect(screen.queryByText('Tool failed')).toBeNull();
    expect(
      screen.queryByText('Codex sent an unsupported App Server notification.'),
    ).toBeNull();
    const warning = screen.getByText(
      'The provider connection was briefly interrupted.',
    );
    expect(warning.closest('[role="status"]')?.className).not.toMatch(
      /bg-app-control-hover|rounded/,
    );
  });

  it('renders a provider failure as a transparent inline alert', async () => {
    const reset = vi.fn();
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={{
          state: {
            kind: 'failed',
            projection: null,
            message: 'The provider stopped unexpectedly.',
          },
          reset,
        }}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The provider stopped unexpectedly.');
    expect(alert.classList).not.toContain('bg-app-control-hover');
    expect(alert.className).not.toMatch(/rounded/);

    // Nothing to resend (no user message), so the failure can only be dismissed.
    expect(
      screen.queryByRole('button', { name: 'Spróbuj ponownie' }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Zamknij' }));
    expect(reset).toHaveBeenCalledOnce();
  });

  it('moves full provider cancellation into the composer and requires two Escape presses', async () => {
    const user = userEvent.setup();
    const cancel = vi.fn();
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={{
          state: {
            kind: 'running',
            timing: { startedAt: Date.now() },
            projection: {
              runId: 'run-cancel',
              rootNodeId: 'root-cancel',
              diagnostics: [],
              nodes: {
                'root-cancel': agentNode({
                  id: 'root-cancel',
                  parentId: null,
                  label: 'Root',
                  targetedStop: false,
                }),
              },
            },
          },
          reset: vi.fn(),
          cancel,
          stop: vi.fn(),
        }}
      />,
    );

    const composer = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(
      screen.getByRole('button', { name: 'Stop generation' }),
    ).toBeTruthy();
    expect(screen.queryByText('Stop')).toBeNull();

    await user.click(composer);
    await user.keyboard('{Escape}');
    expect(cancel).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('keeps a pending root steer below the transcript that was already streamed', async () => {
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        pendingMessages={[
          {
            id: 'steer-pending',
            role: 'user',
            content: 'Use blue instead of black',
          },
        ]}
        agentRun={{
          state: {
            kind: 'running',
            projection: {
              runId: 'run-1',
              rootNodeId: 'root-1',
              diagnostics: [],
              nodes: {
                'root-1': {
                  id: 'root-1',
                  parentId: null,
                  label: 'Root',
                  status: 'running',
                  capabilities: { directInput: true, targetedStop: true },
                  transcript: [
                    {
                      kind: 'activity',
                      id: 'reasoning-before-steer',
                      label: 'Reasoning',
                      status: 'in-progress',
                    },
                    {
                      kind: 'message',
                      id: 'answer-before-steer',
                      role: 'assistant',
                      content: 'I am preparing the first version.',
                    },
                  ],
                  transcriptTurnIdByItemId: {
                    'reasoning-before-steer': 'turn-1',
                    'answer-before-steer': 'turn-1',
                  },
                },
              },
            },
          },
          reset: vi.fn(),
        }}
      />,
    );

    expect(
      transcriptItemIds(screen.getByRole('log', { name: 'Conversation' })),
    ).toEqual([
      'reasoning-before-steer',
      'answer-before-steer',
      'steer-pending',
    ]);
  });

  it('replaces root with current child activity in the same stable transcript renderer', async () => {
    const user = userEvent.setup();
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={runningAgentRun('root-semantic-parity', {
          'root-semantic-parity': agentNode({
            id: 'root-semantic-parity',
            parentId: null,
            label: 'Root agent',
            transcript: [
              {
                kind: 'message',
                id: 'root-message',
                role: 'assistant',
                content: 'Root is delegating the canvas work.',
              },
              {
                kind: 'activity',
                id: 'root-command',
                label: 'Running root command',
                status: 'completed',
              },
              {
                kind: 'delegation',
                id: 'root-delegation',
                childNodeIds: ['codex-child', 'claude-child'],
                label: 'Canvas implementation',
                status: 'in-progress',
              },
            ],
          }),
          'codex-child': agentNode({
            id: 'codex-child',
            parentId: 'root-semantic-parity',
            label: 'Codex child',
            transcript: [
              {
                kind: 'message',
                id: 'codex-message',
                role: 'assistant',
                content: 'Codex is editing the canvas.',
              },
              {
                kind: 'activity',
                id: 'codex-command',
                label: 'Running command',
                status: 'completed',
              },
              {
                kind: 'activity',
                id: 'codex-search',
                label: 'Searching the web',
                status: 'completed',
              },
              {
                kind: 'activity',
                id: 'codex-tool',
                label: 'Using canvas tool',
                status: 'in-progress',
              },
              {
                kind: 'activity',
                id: 'codex-file-change',
                label: 'Changing canvas file',
                status: 'completed',
              },
            ],
          }),
          'claude-child': agentNode({
            id: 'claude-child',
            parentId: 'root-semantic-parity',
            label: 'Claude child',
            transcript: [
              {
                kind: 'message',
                id: 'claude-message',
                role: 'assistant',
                content: 'Claude is editing the canvas.',
              },
              {
                kind: 'activity',
                id: 'claude-tool',
                label: 'Using Claude canvas tool',
                status: 'in-progress',
              },
            ],
          }),
        })}
      />,
    );

    const transcript = screen.getByRole('log', { name: 'Conversation' });
    expect(transcriptItemIds(transcript)).toEqual([
      'root-message',
      'root-delegation',
    ]);

    await user.click(
      within(transcript).getByRole('button', { name: 'Open Codex child' }),
    );

    expect(screen.getByRole('log', { name: 'Conversation' })).toBe(transcript);
    expect(
      within(transcript).queryByText('Root is delegating the canvas work.'),
    ).toBeNull();
    expect(
      within(transcript).getByText('Codex is editing the canvas.'),
    ).toBeTruthy();
    expect(within(transcript).queryByText('Running command')).toBeNull();
    expect(within(transcript).queryByText('Searching the web')).toBeNull();
    expect(within(transcript).getByText('Using canvas tool')).toBeTruthy();
    expect(within(transcript).queryByText('Changing canvas file')).toBeNull();
    expect(transcriptItemIds(transcript)).toEqual([
      'codex-message',
      'codex-tool',
    ]);

    const backToRoot = screen.getByRole('button', {
      name: 'Back to Root agent',
    });
    expect(backToRoot.classList.contains('text-label')).toBe(true);
    expect(backToRoot.classList.contains('text-title')).toBe(false);
    await user.click(backToRoot);

    expect(
      within(transcript).getByText('Root is delegating the canvas work.'),
    ).toBeTruthy();
    expect(
      within(transcript).getByText('Codex is editing the canvas.'),
    ).toBeTruthy();

    await user.click(
      within(transcript).getByRole('button', { name: 'Open Claude child' }),
    );
    expect(screen.getByRole('log', { name: 'Conversation' })).toBe(transcript);
    expect(
      within(transcript).getByText('Claude is editing the canvas.'),
    ).toBeTruthy();
    expect(
      within(transcript).getByText('Using Claude canvas tool'),
    ).toBeTruthy();
    expect(transcriptItemIds(transcript)).toEqual([
      'claude-message',
      'claude-tool',
    ]);
  });

  it('navigates recursive children from their individual activity containers', async () => {
    const user = userEvent.setup();
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={runningAgentRun('root', {
          root: agentNode({
            id: 'root',
            parentId: null,
            label: 'Root',
            transcript: [
              {
                kind: 'delegation',
                id: 'delegation-active-child',
                childNodeIds: ['active-child'],
                label: 'Active child work',
                status: 'in-progress',
              },
              {
                kind: 'delegation',
                id: 'delegation-completed-child',
                childNodeIds: ['completed-child'],
                label: 'Completed child work',
                status: 'completed',
              },
            ],
          }),
          'active-child': agentNode({
            id: 'active-child',
            parentId: 'root',
            label: 'Active child',
            transcript: [
              {
                kind: 'delegation',
                id: 'delegation-grandchild',
                childNodeIds: ['grandchild'],
                label: 'Grandchild work',
                status: 'in-progress',
              },
            ],
          }),
          'completed-child': agentNode({
            id: 'completed-child',
            parentId: 'root',
            label: 'Completed child',
            status: 'completed',
            targetedStop: false,
            transcript: [
              {
                kind: 'message',
                id: 'completed-child-final',
                role: 'assistant',
                content: 'Completed child final',
              },
            ],
          }),
          grandchild: agentNode({
            id: 'grandchild',
            parentId: 'active-child',
            label: 'Grandchild',
            transcript: [
              {
                kind: 'message',
                id: 'grandchild-progress',
                role: 'assistant',
                content: 'Grandchild progress',
              },
            ],
          }),
        })}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Open Active child' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: 'Open active agent Active child',
      }),
    ).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Open Completed child' }),
    );
    expect(screen.getByText('Completed child final')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to Root' }));

    await user.click(screen.getByRole('button', { name: 'Open Active child' }));
    expect(
      screen.getByRole('button', { name: 'Open Grandchild' }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Open Grandchild' }));
    expect(screen.getByText('Grandchild progress')).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Back to Active child' }),
    );
    expect(
      screen.getByRole('button', { name: 'Open Grandchild' }),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to Root' }));
    expect(
      screen.getByRole('button', { name: 'Open Active child' }),
    ).toBeTruthy();
  });

  it('preserves the exact root draft in child presentation without lifecycle callbacks', async () => {
    const user = userEvent.setup();
    const onSendMessage = vi.fn(() => true);
    const stop = vi.fn();
    const reset = vi.fn();
    const view = await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={onSendMessage}
        agentRun={terminalAgentRun(
          'root-draft-preservation',
          {
            'root-draft-preservation': agentNode({
              id: 'root-draft-preservation',
              parentId: null,
              label: 'Root',
              status: 'completed',
              targetedStop: false,
              transcript: [
                {
                  kind: 'delegation',
                  id: 'delegation-draft-child',
                  childNodeIds: ['draft-child'],
                  label: 'Finished child work',
                  status: 'completed',
                },
              ],
            }),
            'draft-child': agentNode({
              id: 'draft-child',
              parentId: 'root-draft-preservation',
              label: 'Draft child',
              status: 'completed',
              targetedStop: false,
              transcript: [
                {
                  kind: 'message',
                  id: 'draft-child-final',
                  role: 'assistant',
                  content: 'Child finished without accepting user input.',
                },
              ],
            }),
          },
          { reset, stop },
        )}
      />,
    );

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });
    const exactDraft = 'Keep this exact unsent root draft';
    await user.type(input, exactDraft);

    await user.click(screen.getByRole('button', { name: 'Open Draft child' }));
    expect(input.value).toBe(exactDraft);
    expect(input.disabled).toBe(true);
    expect(send.disabled).toBe(true);
    await user.click(send);
    expect(onSendMessage).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Back to Root' }));
    expect(input.value).toBe(exactDraft);
    expect(input.disabled).toBe(false);
    expect(send.disabled).toBe(false);
    view.unmount();
    expect(stop).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it('remounts continued presentation state without emitting lifecycle callbacks', async () => {
    const user = userEvent.setup();
    const stop = vi.fn();
    const reset = vi.fn();
    const controls = { stop, reset };
    const rootNode = (content: string) =>
      agentNode({
        id: 'root-presentation',
        parentId: null,
        label: 'Root',
        transcript: [
          {
            kind: 'message',
            id: 'presentation-message',
            role: 'assistant',
            content,
          },
        ],
      });
    const view = await renderWithDoc(
      <PresentationHarness
        agentRun={runningAgentRun(
          'root-presentation',
          { 'root-presentation': rootNode('Before hide') },
          controls,
        )}
      />,
    );

    expect(screen.getByText('Before hide')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Show Tokens' }));
    expect(screen.queryByRole('log', { name: 'Conversation' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Tokens' })).toBeTruthy();

    view.rerender(
      <PresentationHarness
        agentRun={runningAgentRun(
          'root-presentation',
          { 'root-presentation': rootNode('Continued while hidden') },
          controls,
        )}
      />,
    );
    expect(screen.queryByText('Continued while hidden')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show AI chat' }));
    expect(screen.getByText('Continued while hidden')).toBeTruthy();
    view.unmount();

    expect(stop).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
  });

  it('keeps completed and stopped child finals out of root while preserving child navigation', async () => {
    const user = userEvent.setup();
    await renderWithDoc(
      <AiChatSpace
        task={{
          ...INITIAL_TASK,
          messages: [
            {
              id: 'durable-root-final',
              turnId: 'turn-root-final',
              role: 'assistant',
              content: 'Root authored final response',
            },
          ],
        }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={terminalAgentRun('root-canvas-boundary', {
          'root-canvas-boundary': agentNode({
            id: 'root-canvas-boundary',
            parentId: null,
            label: 'Root',
            status: 'completed',
            targetedStop: false,
            transcript: [
              {
                kind: 'message',
                id: 'native-root-final',
                role: 'assistant',
                content: 'Root authored final response',
              },
              {
                kind: 'delegation',
                id: 'canvas-delegation',
                childNodeIds: ['canvas-worker', 'stopped-canvas-worker'],
                label: 'Canvas work',
                status: 'failed',
              },
            ],
            transcriptTurnIdByItemId: {
              'native-root-final': 'turn-root-final',
            },
          }),
          'canvas-worker': agentNode({
            id: 'canvas-worker',
            parentId: 'root-canvas-boundary',
            label: 'Canvas worker',
            status: 'completed',
            targetedStop: false,
            transcript: [
              {
                kind: 'message',
                id: 'child-final',
                role: 'assistant',
                content: 'Internal child final',
              },
            ],
          }),
          'stopped-canvas-worker': agentNode({
            id: 'stopped-canvas-worker',
            parentId: 'root-canvas-boundary',
            label: 'Stopped canvas worker',
            status: 'interrupted',
            targetedStop: false,
            transcript: [
              {
                kind: 'message',
                id: 'stopped-child-final',
                role: 'assistant',
                content: 'Stopped child private final',
              },
            ],
          }),
        })}
      />,
    );

    const rootTranscript = screen.getByRole('log', { name: 'Conversation' });
    expect(
      within(rootTranscript).getAllByText('Root authored final response'),
    ).toHaveLength(1);
    expect(
      within(rootTranscript).queryByText('Internal child final'),
    ).toBeNull();
    expect(
      within(rootTranscript).queryByText('Stopped child private final'),
    ).toBeNull();
    await user.click(
      within(rootTranscript).getByRole('button', {
        name: 'Open Canvas worker',
      }),
    );
    expect(
      within(rootTranscript).getByText('Internal child final'),
    ).toBeTruthy();
    expect(
      within(rootTranscript).queryByText('Root authored final response'),
    ).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back to Root' }));
    await user.click(
      within(rootTranscript).getByRole('button', {
        name: 'Open Stopped canvas worker',
      }),
    );
    expect(
      within(rootTranscript).getByText('Stopped child private final'),
    ).toBeTruthy();
    expect(
      within(rootTranscript).queryByText('Internal child final'),
    ).toBeNull();
  });

  it('keeps repeated equal durable messages by identity when a native echo arrives', async () => {
    const repeatedTask: AiTask = {
      ...INITIAL_TASK,
      messages: [
        {
          id: 'durable-first',
          turnId: 'turn-first',
          role: 'user',
          content: 'Repeat this',
        },
        {
          id: 'durable-second',
          turnId: 'turn-second',
          role: 'user',
          content: 'Repeat this',
        },
      ],
    };
    await renderWithDoc(
      <AiChatSpace
        task={repeatedTask}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={{
          state: {
            kind: 'running',
            projection: {
              runId: 'run-repeat',
              rootNodeId: 'root-repeat',
              diagnostics: [],
              nodes: {
                'root-repeat': {
                  id: 'root-repeat',
                  parentId: null,
                  label: 'Root',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: false },
                  transcript: [
                    {
                      kind: 'message',
                      id: 'streamed-second',
                      role: 'user',
                      content: 'Repeat this',
                    },
                  ],
                  transcriptTurnIdByItemId: {
                    'streamed-second': 'turn-second',
                  },
                },
              },
            },
          },
          reset: vi.fn(),
        }}
      />,
    );

    expect(
      within(screen.getByRole('log', { name: 'Conversation' }))
        .getAllByText('Repeat this')
        .map((message) =>
          message
            .closest('[data-transcript-item-id]')
            ?.getAttribute('data-transcript-item-id'),
        ),
    ).toEqual(['durable-first', 'durable-second']);
  });

  it('renders persisted commentary and canvas result as separate messages after reopening', async () => {
    const task = conversationToAiTask({
      version: 1,
      id: 'reopened-design',
      workspaceId: 'workspace',
      title: 'Design',
      selectedModel: 'claude-sonnet',
      createdAt: 1,
      lastActivityAt: 2,
      lifecycle: 'active',
      continuationReference: 'session',
      turns: [
        {
          id: 'turn-complete',
          createdAt: 1,
          status: 'completed',
          entries: [
            {
              kind: 'user-message',
              id: 'request',
              createdAt: 1,
              text: 'Create a page',
            },
            {
              kind: 'assistant-message',
              id: 'answer',
              createdAt: 2,
              parts: [
                {
                  kind: 'text',
                  phase: 'commentary',
                  text: 'Building the layout.',
                },
                { kind: 'text', phase: 'unknown', text: 'Adding the cards.' },
                {
                  kind: 'text',
                  phase: 'final',
                  text: 'The design is saved to canvas.',
                },
              ],
            },
          ],
        },
      ],
    });
    await renderWithDoc(
      <AiChatSpace
        task={task}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
      />,
    );
    const messages = screen
      .getByRole('log', { name: 'Conversation' })
      .querySelectorAll('[data-message-role="assistant"]');
    expect([...messages].map((message) => message.textContent)).toEqual([
      'Building the layout.',
      'Adding the cards.',
      'The design is saved to canvas.',
    ]);
  });

  it('keeps one canonical durable assistant message over native multipart output', async () => {
    const completedTask: AiTask = {
      ...INITIAL_TASK,
      messages: [
        {
          id: 'durable-user',
          turnId: 'turn-complete',
          role: 'user',
          content: 'Finish it',
        },
        {
          id: 'durable-assistant',
          turnId: 'turn-complete',
          role: 'assistant',
          content: 'First part\nSecond part',
        },
      ],
    };
    await renderWithDoc(
      <AiChatSpace
        task={completedTask}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={vi.fn()}
        agentRun={{
          state: {
            kind: 'terminal',
            outcome: 'completed',
            projection: {
              runId: 'run-complete',
              rootNodeId: 'root-complete',
              diagnostics: [],
              nodes: {
                'root-complete': {
                  id: 'root-complete',
                  parentId: null,
                  label: 'Root',
                  status: 'completed',
                  capabilities: { directInput: false, targetedStop: false },
                  transcript: [
                    {
                      kind: 'message',
                      id: 'streamed-part-one',
                      role: 'assistant',
                      content: 'First part',
                    },
                    {
                      kind: 'message',
                      id: 'streamed-part-two',
                      role: 'assistant',
                      content: 'Second part',
                    },
                  ],
                  transcriptTurnIdByItemId: {
                    'streamed-part-one': 'turn-complete',
                    'streamed-part-two': 'turn-complete',
                  },
                },
              },
            },
          },
          reset: vi.fn(),
        }}
      />,
    );

    const assistantMessages = screen
      .getByRole('log', { name: 'Conversation' })
      .querySelectorAll('[data-message-role="assistant"]');
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0]?.getAttribute('data-transcript-item-id')).toBe(
      'durable-assistant',
    );
    expect(assistantMessages[0]?.textContent).toBe('First part\nSecond part');
  });

  it('appends a submitted user message and clears the shared composer', async () => {
    const user = userEvent.setup();
    await renderWithDoc(<Harness />);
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
      await renderWithDoc(<Harness />);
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
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSendMessage={async () => {
          throw new Error('Conversation storage is unavailable');
        }}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, 'Keep this prompt');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    // An unrecognised exception is never shown verbatim.
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Nie udało się wysłać wiadomości.',
    );
    expect(input.value).toBe('Keep this prompt');
    expect(input.disabled).toBe(false);
  });

  it('matches chat text size with regular weight for the AI task title', async () => {
    await renderWithDoc(<HeaderHarness />);

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Untitled task',
    });

    expect(heading.classList.contains('text-title')).toBe(true);
    expect(heading.classList.contains('text-label')).toBe(false);
    expect(heading.classList.contains('font-normal')).toBe(true);
  });

  it('renames the task through the actions menu', async () => {
    const user = userEvent.setup();
    await renderWithDoc(<HeaderHarness />);

    const actions = screen.getByRole('button', {
      name: 'Actions for Untitled task',
    });
    expect(actions.classList.contains('rounded-[12px]')).toBe(true);
    await user.click(actions);
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));

    const input = screen.getByRole('textbox', { name: 'Task name' });
    expect(input.classList.contains('rounded-[12px]')).toBe(true);
    await user.clear(input);
    await user.type(input, 'Toolbar polish{Enter}');

    expect(
      screen.getByRole('heading', { level: 2, name: 'Toolbar polish' }),
    ).toBeTruthy();
  });
});
