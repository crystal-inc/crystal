import { useState } from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import type { AgentRunNodeProjection } from '@/features/ai-agent/agentRunState';
import {
  conversationToAiTask,
  type Conversation,
} from '@/features/conversations';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';
import type { LiveDraftStateV1 } from '@/features/live-draft';
import { renderWithDoc } from '../../_test-utils';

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
      draft={draft}
      task={task}
      availableModels={AVAILABLE_MODELS}
      onSelectModel={(selectedModel) =>
        setTask((current) => ({ ...current, selectedModel }))
      }
      onSubmitConversationPrompt={recordPrompt}
    />
  );
}

function runningAgentRun(
  nodes: Readonly<Record<string, AgentRunNodeProjection>>,
  rootNodeId: string,
) {
  return {
    state: {
      kind: 'running' as const,
      projection: {
        runId: `run-${rootNodeId}`,
        rootNodeId,
        diagnostics: [],
        nodes,
      },
    },
    reset: vi.fn(),
    stop: vi.fn(),
  };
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
  it('delegates only to the durable conversation owner when draft UI is present', async () => {
    const user = userEvent.setup();
    const onSubmitConversationPrompt = vi.fn(() => true);
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSubmitConversationPrompt={onSubmitConversationPrompt}
        draft={{
          state: { kind: 'idle' },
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

    expect(onSubmitConversationPrompt).toHaveBeenCalledOnce();
    expect(onSubmitConversationPrompt).toHaveBeenCalledWith('A pricing page');
  });

  it('deduplicates durable and native prompt projections while rendering progressive lanes', async () => {
    const user = userEvent.setup();
    const onSubmitConversationPrompt = vi.fn(() => true);
    const view = await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSubmitConversationPrompt={onSubmitConversationPrompt}
        draft={{
          state: { kind: 'idle' },
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'One durable canvas prompt',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onSubmitConversationPrompt).toHaveBeenCalledOnce();
    expect(onSubmitConversationPrompt).toHaveBeenCalledWith(
      'One durable canvas prompt',
    );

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
        onSubmitConversationPrompt={onSubmitConversationPrompt}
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
        draft={{
          state: {
            kind: 'drafting',
            slots: [
              { sectionId: 'hero', intent: 'Hero', complete: true },
              { sectionId: 'pricing', intent: 'Pricing', complete: false },
            ],
            timeline: [
              {
                itemId: 'draft-message',
                seq: 1,
                kind: 'message',
                provenance: 'model',
                status: 'active',
                text: 'Building the next canvas revision',
              },
              {
                itemId: 'draft-activity',
                seq: 2,
                kind: 'activity',
                provenance: 'host',
                status: 'active',
                text: 'Validating the draft',
              },
            ],
          },
          finish: vi.fn(),
          cancel: vi.fn(),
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
    expect(screen.getByText('Building the next canvas revision')).toBeTruthy();
    expect(screen.getByText(/Validating the draft/)).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Planned sections' })).toBeTruthy();
  });

  it('submits a text-chat prompt through the same durable owner', async () => {
    const user = userEvent.setup();
    const onSubmitConversationPrompt = vi.fn(() => true);
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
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
  });

  it('disables a second send while the accepted turn is nonterminal', async () => {
    const user = userEvent.setup();
    let finishSubmission!: () => void;
    const submissionPending = new Promise<boolean>((resolve) => {
      finishSubmission = () => resolve(true);
    });
    const onSubmitConversationPrompt = vi.fn(() => submissionPending);
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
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

  it('still records the durable prompt while another draft is active', async () => {
    const user = userEvent.setup();
    const onSubmitConversationPrompt = vi.fn(() => true);
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSubmitConversationPrompt={onSubmitConversationPrompt}
        draft={{
          state: { kind: 'drafting', slots: [], timeline: [] },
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
    await user.type(input, 'Record this request');
    expect(send.disabled).toBe(false);
    await user.click(send);

    expect(onSubmitConversationPrompt).toHaveBeenCalledWith(
      'Record this request',
    );
    expect(input.value).toBe('');
    expect(input.disabled).toBe(false);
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
      timeline: [],
    };
    await renderWithDoc(
      <Harness
        draft={{
          state: drafting,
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
    ).toBe(false);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Cancel draft' }));
    expect(cancel).toHaveBeenCalledTimes(1);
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
    expect(screen.queryByRole('option', { name: 'Claude Haiku' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'GPT-5.6 Terra' }));

    expect(modelSelect.textContent).toContain('GPT-5.6 Terra');
  });

  it('locks model selection after a message exists', async () => {
    await renderWithDoc(<Harness />);

    expect(
      screen
        .getByRole('combobox', { name: 'AI model' })
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('keeps a reopened nonterminal turn uncertain and disables another send', async () => {
    await renderWithDoc(
      <Harness initialTask={reopenedTask({ status: 'pending' })} />,
    );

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
    async ({ task, message, disabled }) => {
      await renderWithDoc(<Harness initialTask={task} />);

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
    async ({ status, message }) => {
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

  it('retains the selected model when the draft reports a provider failure', async () => {
    await renderWithDoc(
      <Harness
        initialTask={{ ...INITIAL_TASK, selectedModel: 'claude-opus' }}
        draft={{
          state: { kind: 'failed' },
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
      timeline: [],
    };

    await renderWithDoc(
      <Harness
        draft={{
          state: ready,
          finish,
          cancel: vi.fn(),
        }}
      />,
    );

    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Ask AI' })
        .disabled,
    ).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Keep draft' }));
    expect(finish).toHaveBeenCalledOnce();
  });

  it('is chat only when the build cannot run a draft', async () => {
    await renderWithDoc(<Harness />);

    expect(screen.queryByRole('region', { name: 'Draft progress' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
  });

  it.each([
    { kind: 'idle' } as const,
    { kind: 'failed' } as const,
    { kind: 'kept', rootIds: ['root-1'] } as const,
  ])('keeps submission enabled in $kind state', async (state) => {
    await renderWithDoc(
      <Harness
        draft={{
          state,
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
    expect(
      assistantMessage
        .closest('[data-message-role]')
        ?.classList.contains('bg-app-control-hover'),
    ).toBe(false);
  });

  it('overlays the native root transcript without hiding durable conversation messages', async () => {
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSubmitConversationPrompt={vi.fn()}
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

  it('replaces root with child semantic activity in the same stable transcript renderer', async () => {
    const user = userEvent.setup();
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSubmitConversationPrompt={vi.fn()}
        agentRun={{
          state: {
            kind: 'running',
            projection: {
              runId: 'run-semantic-parity',
              rootNodeId: 'root-semantic-parity',
              diagnostics: [],
              nodes: {
                'root-semantic-parity': {
                  id: 'root-semantic-parity',
                  parentId: null,
                  label: 'Root agent',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: false },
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
                  transcriptTurnIdByItemId: {},
                },
                'codex-child': {
                  id: 'codex-child',
                  parentId: 'root-semantic-parity',
                  label: 'Codex child',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: true },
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
                  transcriptTurnIdByItemId: {},
                },
                'claude-child': {
                  id: 'claude-child',
                  parentId: 'root-semantic-parity',
                  label: 'Claude child',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: true },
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
      Array.from(
        transcript.querySelectorAll<HTMLElement>('[data-transcript-item-id]'),
        (item) => item.dataset.transcriptItemId,
      ),
    ).toEqual(['root-message', 'root-command', 'root-delegation']);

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
    expect(within(transcript).getByText('Running command')).toBeTruthy();
    expect(within(transcript).getByText('Searching the web')).toBeTruthy();
    expect(within(transcript).getByText('Using canvas tool')).toBeTruthy();
    expect(within(transcript).getByText('Changing canvas file')).toBeTruthy();
    expect(
      Array.from(
        transcript.querySelectorAll<HTMLElement>('[data-transcript-item-id]'),
        (item) => item.dataset.transcriptItemId,
      ),
    ).toEqual([
      'codex-message',
      'codex-command',
      'codex-search',
      'codex-tool',
      'codex-file-change',
    ]);

    await user.click(
      screen.getByRole('button', { name: 'Back to Root agent' }),
    );

    expect(
      within(transcript).getByText('Root is delegating the canvas work.'),
    ).toBeTruthy();
    expect(
      within(transcript).queryByText('Codex is editing the canvas.'),
    ).toBeNull();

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
    expect(
      Array.from(
        transcript.querySelectorAll<HTMLElement>('[data-transcript-item-id]'),
        (item) => item.dataset.transcriptItemId,
      ),
    ).toEqual(['claude-message', 'claude-tool']);
  });

  it('navigates recursive children while listing only active direct children', async () => {
    const user = userEvent.setup();
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSubmitConversationPrompt={vi.fn()}
        agentRun={runningAgentRun(
          {
            root: {
              id: 'root',
              parentId: null,
              label: 'Root',
              status: 'running',
              capabilities: { directInput: false, targetedStop: false },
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
              transcriptTurnIdByItemId: {},
            },
            'active-child': {
              id: 'active-child',
              parentId: 'root',
              label: 'Active child',
              status: 'running',
              capabilities: { directInput: false, targetedStop: true },
              transcript: [
                {
                  kind: 'delegation',
                  id: 'delegation-grandchild',
                  childNodeIds: ['grandchild'],
                  label: 'Grandchild work',
                  status: 'in-progress',
                },
              ],
              transcriptTurnIdByItemId: {},
            },
            'completed-child': {
              id: 'completed-child',
              parentId: 'root',
              label: 'Completed child',
              status: 'completed',
              capabilities: { directInput: false, targetedStop: false },
              transcript: [
                {
                  kind: 'message',
                  id: 'completed-child-final',
                  role: 'assistant',
                  content: 'Completed child final',
                },
              ],
              transcriptTurnIdByItemId: {},
            },
            grandchild: {
              id: 'grandchild',
              parentId: 'active-child',
              label: 'Grandchild',
              status: 'running',
              capabilities: { directInput: false, targetedStop: true },
              transcript: [
                {
                  kind: 'message',
                  id: 'grandchild-progress',
                  role: 'assistant',
                  content: 'Grandchild progress',
                },
              ],
              transcriptTurnIdByItemId: {},
            },
          },
          'root',
        )}
      />,
    );

    const rootActiveAgents = screen.getByRole('list', {
      name: 'Active agents',
    });
    expect(
      within(rootActiveAgents).getByRole('button', {
        name: 'Open active agent Active child',
      }),
    ).toBeTruthy();
    expect(
      within(rootActiveAgents).queryByRole('button', {
        name: 'Open active agent Completed child',
      }),
    ).toBeNull();

    await user.click(
      screen.getByRole('button', { name: 'Open Completed child' }),
    );
    expect(screen.getByText('Completed child final')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to Root' }));

    await user.click(screen.getByRole('button', { name: 'Open Active child' }));
    const childActiveAgents = screen.getByRole('list', {
      name: 'Active agents',
    });
    expect(
      within(childActiveAgents).getByRole('button', {
        name: 'Open active agent Grandchild',
      }),
    ).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Open Grandchild' }));
    expect(screen.getByText('Grandchild progress')).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Back to Active child' }),
    );
    expect(screen.getByText('Grandchild work')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to Root' }));
    expect(screen.getByText('Active child work')).toBeTruthy();
  });

  it('preserves the exact unsent root draft while disabling the child composer', async () => {
    const user = userEvent.setup();
    const onSubmitConversationPrompt = vi.fn(() => true);
    await renderWithDoc(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSubmitConversationPrompt={onSubmitConversationPrompt}
        agentRun={{
          state: {
            kind: 'terminal',
            outcome: 'completed',
            projection: {
              runId: 'run-draft-preservation',
              rootNodeId: 'root-draft-preservation',
              diagnostics: [],
              nodes: {
                'root-draft-preservation': {
                  id: 'root-draft-preservation',
                  parentId: null,
                  label: 'Root',
                  status: 'completed',
                  capabilities: { directInput: false, targetedStop: false },
                  transcript: [
                    {
                      kind: 'delegation',
                      id: 'delegation-draft-child',
                      childNodeIds: ['draft-child'],
                      label: 'Finished child work',
                      status: 'completed',
                    },
                  ],
                  transcriptTurnIdByItemId: {},
                },
                'draft-child': {
                  id: 'draft-child',
                  parentId: 'root-draft-preservation',
                  label: 'Draft child',
                  status: 'completed',
                  capabilities: { directInput: false, targetedStop: false },
                  transcript: [
                    {
                      kind: 'message',
                      id: 'draft-child-final',
                      role: 'assistant',
                      content: 'Child finished without accepting user input.',
                    },
                  ],
                  transcriptTurnIdByItemId: {},
                },
              },
            },
          },
          reset: vi.fn(),
        }}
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
    expect(onSubmitConversationPrompt).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Back to Root' }));
    expect(input.value).toBe(exactDraft);
    expect(input.disabled).toBe(false);
    expect(send.disabled).toBe(false);
  });

  it('labels canvas work without leaking internal or child text into root history', async () => {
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
        onSubmitConversationPrompt={vi.fn()}
        agentRun={{
          state: {
            kind: 'terminal',
            outcome: 'completed',
            projection: {
              runId: 'run-canvas-boundary',
              rootNodeId: 'root-canvas-boundary',
              diagnostics: [],
              nodes: {
                'root-canvas-boundary': {
                  id: 'root-canvas-boundary',
                  parentId: null,
                  label: 'Root',
                  status: 'completed',
                  capabilities: { directInput: false, targetedStop: false },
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
                      childNodeIds: ['canvas-worker'],
                      label: 'Canvas work',
                      status: 'completed',
                    },
                  ],
                  transcriptTurnIdByItemId: {
                    'native-root-final': 'turn-root-final',
                  },
                },
                'canvas-worker': {
                  id: 'canvas-worker',
                  parentId: 'root-canvas-boundary',
                  label: 'Canvas worker',
                  status: 'completed',
                  capabilities: { directInput: false, targetedStop: false },
                  transcript: [
                    {
                      kind: 'message',
                      id: 'child-final',
                      role: 'assistant',
                      content: 'Internal child final',
                    },
                  ],
                  transcriptTurnIdByItemId: {},
                },
              },
            },
          },
          reset: vi.fn(),
        }}
        draft={{
          state: {
            kind: 'drafting',
            slots: [
              { sectionId: 'hero', intent: 'Hero section', complete: false },
            ],
            timeline: [
              {
                itemId: 'frontier-internal',
                seq: 1,
                kind: 'message',
                provenance: 'model',
                status: 'active',
                text: 'Internal Frontier section text',
              },
            ],
          },
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );

    expect(screen.getByText('Editing canvas')).toBeTruthy();
    const rootTranscript = screen.getByRole('log', { name: 'Conversation' });
    expect(
      within(rootTranscript).getAllByText('Root authored final response'),
    ).toHaveLength(1);
    expect(
      within(rootTranscript).queryByText('Internal child final'),
    ).toBeNull();
    expect(
      within(rootTranscript).queryByText('Internal Frontier section text'),
    ).toBeNull();
    expect(screen.getByText('Internal Frontier section text')).toBeTruthy();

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
        onSubmitConversationPrompt={vi.fn()}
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
        .map((message) => message.getAttribute('data-transcript-item-id')),
    ).toEqual(['durable-first', 'durable-second']);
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
        onSubmitConversationPrompt={vi.fn()}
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
    const cancelDraft = vi.fn();
    await renderWithDoc(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onSubmitConversationPrompt={async () => {
          throw new Error('Conversation storage is unavailable');
        }}
        draft={{
          state: { kind: 'idle' },
          finish: vi.fn(),
          cancel: cancelDraft,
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
    expect(cancelDraft).not.toHaveBeenCalled();
  });

  it('renames the task through the actions menu', async () => {
    const user = userEvent.setup();
    await renderWithDoc(<HeaderHarness />);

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
