import { useState } from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';
import type { LiveDraftStateV1 } from '@/features/live-draft';
import {
  emitLocalFileDrag,
  pickLocalFiles,
  resetLocalFileDrag,
} from '../../_setup/clientHost';

const INITIAL_TASK: AiTask = {
  id: 'task-1',
  title: 'Untitled task',
  selectedModel: 'claude-sonnet',
  messages: [
    {
      id: 'message-user',
      role: 'user',
      content: 'Make the toolbar tighter',
      attachments: [],
    },
    {
      id: 'message-assistant',
      role: 'assistant',
      content: 'I adjusted the spacing.',
      attachments: [],
    },
  ],
};

const AVAILABLE_MODELS = [
  { id: 'claude-sonnet', displayName: 'Claude Sonnet' },
  { id: 'claude-opus', displayName: 'Claude Opus' },
  { id: 'gpt-5.6-terra', displayName: 'GPT-5.6 Terra' },
] as const;

function Harness({
  draft,
  initialTask = INITIAL_TASK,
}: Readonly<{
  draft?: React.ComponentProps<typeof AiChatSpace>['draft'];
  initialTask?: AiTask;
}> = {}) {
  const [task, setTask] = useState<AiTask>(initialTask);

  return (
    <AiChatSpace
      draft={draft}
      task={task}
      availableModels={AVAILABLE_MODELS}
      onSelectModel={(selectedModel) =>
        setTask((current) => ({ ...current, selectedModel }))
      }
      onRecordPrompt={(content) =>
        setTask((current) => ({
          ...current,
          messages: [
            ...current.messages,
            {
              id: `message-${current.messages.length + 1}`,
              role: 'user',
              content,
              attachments: [],
            },
          ],
        }))
      }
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

function setConversationPanelBounds(panel: HTMLElement): void {
  vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({
    x: 10,
    y: 20,
    left: 10,
    top: 20,
    right: 210,
    bottom: 320,
    width: 200,
    height: 300,
    toJSON: () => ({}),
  } as DOMRect);
}

afterEach(() => {
  cleanup();
  resetLocalFileDrag();
  pickLocalFiles.mockReset();
  pickLocalFiles.mockResolvedValue([]);
});

describe('AiChatSpace', () => {
  it('records the prompt and starts exactly one Frontier draft', async () => {
    const user = userEvent.setup();
    const start = vi.fn(() => true);
    const onRecordPrompt = vi.fn();
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
        draft={{
          state: { kind: 'idle' },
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

    expect(onRecordPrompt).toHaveBeenCalledOnce();
    expect(onRecordPrompt).toHaveBeenCalledWith('A pricing page', []);
    expect(start).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledWith('A pricing page', 'claude-sonnet');
  });

  it('runs the local /ai-flow command without starting a Frontier draft', async () => {
    const user = userEvent.setup();
    const startDraft = vi.fn(() => true);
    const startDemo = vi.fn((onAccepted: () => void) => {
      onAccepted();
      return true;
    });
    const onRecordPrompt = vi.fn();
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
        demo={{ running: false, start: startDemo, cancel: vi.fn() }}
        draft={{
          state: { kind: 'idle' },
          start: startDraft,
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      '/ai-flow{Enter}',
    );

    expect(startDemo).toHaveBeenCalledOnce();
    expect(startDraft).not.toHaveBeenCalled();
    expect(onRecordPrompt).toHaveBeenCalledWith('/ai-flow', []);
  });

  it('keeps a duplicate /ai-flow command intact when the runtime rejects a stale-looking active run', async () => {
    const user = userEvent.setup();
    const startDemo = vi.fn((_onAccepted: () => void) => false);
    const onRecordPrompt = vi.fn();
    const requestFrame = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation(() => 1);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
        demo={{ running: false, start: startDemo, cancel: vi.fn() }}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, '/ai-flow{Enter}');

    expect(startDemo).toHaveBeenCalledOnce();
    expect(onRecordPrompt).not.toHaveBeenCalled();
    expect(input.value).toBe('/ai-flow');
    expect(requestFrame).not.toHaveBeenCalled();
  });

  it('does not record, clear, scroll, or start a second gateway run when start refuses an active run', async () => {
    const user = userEvent.setup();
    const gatewayRun = vi.fn((_prompt: string) => undefined);
    gatewayRun('already running');
    const start = vi.fn((_prompt: string, _model: string) => false);
    const onRecordPrompt = vi.fn();
    const requestFrame = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation(() => 1);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
        draft={{
          // The run is authoritative even if React has not painted its latest state yet.
          state: { kind: 'idle' },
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

    await user.type(input, 'A second request');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(start).toHaveBeenCalledOnce();
    expect(gatewayRun).toHaveBeenCalledOnce();
    expect(onRecordPrompt).not.toHaveBeenCalled();
    expect(input.value).toBe('A second request');
    expect(requestFrame).not.toHaveBeenCalled();
  });

  it('keeps the drafting composer ready for the next prompt and cancels from its Stop control', async () => {
    const user = userEvent.setup();
    const cancel = vi.fn();
    const start = vi.fn(() => false);
    const onRecordPrompt = vi.fn();
    const drafting: LiveDraftStateV1 = {
      kind: 'drafting',
      slots: [
        { sectionId: 's1', intent: 'Hero', complete: true },
        { sectionId: 's2', intent: 'Pricing table', complete: false },
      ],
    };
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
        draft={{
          state: drafting,
          start,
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
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    await user.type(input, 'A next prompt{Enter}');

    expect(start).not.toHaveBeenCalled();
    expect(onRecordPrompt).not.toHaveBeenCalled();
    expect(input.value).toBe('A next prompt');

    await user.click(screen.getByRole('button', { name: 'Stop generation' }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: 'Cancel draft' })).toBeNull();
  });

  it('records selected local references with an accepted prompt without sending paths to the draft', async () => {
    const user = userEvent.setup();
    const start = vi.fn(() => true);
    const onRecordPrompt = vi.fn();
    pickLocalFiles.mockResolvedValue([
      {
        path: '/tmp/hero.png',
        name: 'hero.png',
        previewUrl: 'asset://hero',
      },
      {
        path: '/tmp/hero.png',
        name: 'duplicate-hero.png',
        previewUrl: 'asset://duplicate-hero',
      },
      { path: '/tmp/brief.md', name: 'brief.md' },
    ]);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
        draft={{
          state: { kind: 'idle' },
          start,
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Add attachments' }));

    expect(
      screen.getByRole<HTMLImageElement>('img', { name: 'hero.png' }).src,
    ).toBe('asset://hero');
    expect(screen.getByText('brief.md')).toBeTruthy();
    expect(
      screen.queryByRole('img', { name: 'duplicate-hero.png' }),
    ).toBeNull();

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    await user.type(input, 'Use these references');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onRecordPrompt).toHaveBeenCalledWith('Use these references', [
      expect.objectContaining({ path: '/tmp/hero.png', kind: 'image' }),
      expect.objectContaining({ path: '/tmp/brief.md', kind: 'file' }),
    ]);
    expect(start).toHaveBeenCalledWith('Use these references', 'claude-sonnet');
    expect(start).not.toHaveBeenCalledWith(expect.stringContaining('/tmp/'));
    expect(input.value).toBe('');
    expect(screen.queryByRole('img', { name: 'hero.png' })).toBeNull();
    expect(screen.queryByText('brief.md')).toBeNull();
  });

  it('shows the drop affordance only while files are over the conversation panel', () => {
    render(<Harness />);
    const panel = screen.getByRole('region', { name: 'AI conversation' });
    setConversationPanelBounds(panel);

    act(() => {
      emitLocalFileDrag({
        type: 'enter',
        position: { x: 40, y: 60 },
      });
    });
    const dropAffordance = screen.getByRole('status', {
      name: 'Drop files to attach',
    });
    expect(dropAffordance.classList.contains('border-[var(--app-ink)]')).toBe(
      true,
    );
    expect(
      dropAffordance.classList.contains('bg-[var(--app-surface-bg)]'),
    ).toBe(true);
    expect(dropAffordance.classList.contains('border-[var(--selection)]')).toBe(
      false,
    );
    const dropLabel = within(dropAffordance).getByText('Drop files to attach');
    expect(dropLabel.classList.contains('bg-app-inverted')).toBe(true);
    expect(dropLabel.classList.contains('text-app-inverted-foreground')).toBe(
      true,
    );

    act(() => {
      emitLocalFileDrag({
        type: 'over',
        position: { x: 240, y: 60 },
      });
    });
    expect(
      screen.queryByRole('status', { name: 'Drop files to attach' }),
    ).toBeNull();
  });

  it('adds images and files dropped anywhere inside the conversation panel', () => {
    render(<Harness />);
    const panel = screen.getByRole('region', { name: 'AI conversation' });
    setConversationPanelBounds(panel);

    act(() => {
      emitLocalFileDrag({
        type: 'drop',
        position: { x: 240, y: 60 },
        files: [
          {
            path: '/tmp/outside.png',
            name: 'outside.png',
            previewUrl: 'asset://outside',
          },
        ],
      });
    });
    expect(screen.queryByRole('img', { name: 'outside.png' })).toBeNull();

    act(() => {
      emitLocalFileDrag({
        type: 'drop',
        position: { x: 40, y: 300 },
        files: [
          {
            path: '/tmp/hero.png',
            name: 'hero.png',
            previewUrl: 'asset://hero',
          },
          { path: '/tmp/brief.md', name: 'brief.md' },
          { path: '/tmp/hero.png', name: 'hero-copy.png' },
        ],
      });
    });

    expect(
      screen.getByRole<HTMLImageElement>('img', { name: 'hero.png' }).src,
    ).toBe('asset://hero');
    expect(screen.getByText('brief.md')).toBeTruthy();
    expect(screen.queryByText('hero-copy.png')).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled,
    ).toBe(false);
  });

  it('records and clears an image-only message', async () => {
    const user = userEvent.setup();
    const start = vi.fn(() => true);
    const onRecordPrompt = vi.fn();
    pickLocalFiles.mockResolvedValue([
      {
        path: '/tmp/hero.png',
        name: 'hero.png',
        previewUrl: 'asset://hero',
      },
    ]);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
        draft={{
          state: { kind: 'idle' },
          start,
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Add attachments' }));
    const send = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Send',
    });
    expect(send.disabled).toBe(false);

    await user.click(send);

    expect(start).toHaveBeenCalledWith('', 'claude-sonnet');
    expect(onRecordPrompt).toHaveBeenCalledWith('', [
      expect.objectContaining({ path: '/tmp/hero.png', kind: 'image' }),
    ]);
    expect(screen.queryByRole('img', { name: 'hero.png' })).toBeNull();
  });

  it('keeps the prompt and references when starting a draft is refused', async () => {
    const user = userEvent.setup();
    const onRecordPrompt = vi.fn();
    pickLocalFiles.mockResolvedValue([
      { path: '/tmp/brief.md', name: 'brief.md' },
    ]);
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
        draft={{
          state: { kind: 'idle' },
          start: () => false,
          finish: vi.fn(),
          cancel: vi.fn(),
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Add attachments' }));
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    await user.type(input, 'Retry this prompt');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(onRecordPrompt).not.toHaveBeenCalled();
    expect(input.value).toBe('Retry this prompt');
    expect(screen.getByText('brief.md')).toBeTruthy();
  });

  it('keeps the existing prompt and references when the native picker rejects', async () => {
    const user = userEvent.setup();
    const unhandled = vi.fn();
    window.addEventListener('unhandledrejection', unhandled);
    pickLocalFiles.mockResolvedValueOnce([
      { path: '/tmp/brief.md', name: 'brief.md' },
    ]);
    pickLocalFiles.mockRejectedValueOnce(new Error('Native picker closed'));
    render(<Harness />);

    try {
      await user.click(screen.getByRole('button', { name: 'Add attachments' }));
      const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
        name: 'Ask AI',
      });
      await user.type(input, 'Keep this prompt');
      await user.click(screen.getByRole('button', { name: 'Add attachments' }));

      await new Promise<void>((resolve) => queueMicrotask(resolve));

      expect(unhandled).not.toHaveBeenCalled();
      expect(input.value).toBe('Keep this prompt');
      expect(screen.getByText('brief.md')).toBeTruthy();
    } finally {
      window.removeEventListener('unhandledrejection', unhandled);
    }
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

  it('retains the selected model when the draft reports a provider failure', () => {
    render(
      <Harness
        initialTask={{ ...INITIAL_TASK, selectedModel: 'claude-opus' }}
        draft={{
          state: { kind: 'failed' },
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
  ])(
    'keeps the composer editable in $kind state and enables Send for text',
    async (state) => {
      const user = userEvent.setup();
      render(
        <Harness
          draft={{
            state,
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
      const send = screen.getByRole<HTMLButtonElement>('button', {
        name: 'Send',
      });
      expect(send.disabled).toBe(true);

      await user.type(
        screen.getByRole('textbox', { name: 'Ask AI' }),
        'A real prompt',
      );

      expect(send.disabled).toBe(false);
    },
  );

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
    const userBubble = userMessage.closest('[data-message-role]');
    expect(userBubble?.classList.contains('ml-auto')).toBe(true);
    expect(userBubble?.classList.contains('bg-[var(--panel-input-bg)]')).toBe(
      true,
    );
    expect(userBubble?.classList.contains('bg-app-control-hover')).toBe(false);
    expect(userBubble?.classList.contains('rounded-br-md')).toBe(false);
    expect(
      assistantMessage
        .closest('[data-message-role]')
        ?.classList.contains('bg-app-control-hover'),
    ).toBe(false);
  });

  it('shows user attachment references without exposing their local paths', () => {
    render(
      <AiChatSpace
        task={{
          ...INITIAL_TASK,
          messages: [
            {
              id: 'message-with-attachments',
              role: 'user',
              content: 'Use these as the visual direction.',
              attachments: [
                {
                  id: 'attachment-image',
                  path: '/Users/test/Desktop/hero.png',
                  name: 'hero.png',
                  kind: 'image',
                  previewUrl: 'asset://hero',
                },
                {
                  id: 'attachment-file',
                  path: '/Users/test/Documents/brief.md',
                  name: 'brief.md',
                  kind: 'file',
                },
              ],
            },
          ],
        }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
      />,
    );

    const transcript = screen.getByRole('log', { name: 'Conversation' });
    expect(
      within(transcript).getByRole<HTMLImageElement>('img', {
        name: 'hero.png',
      }).src,
    ).toBe('asset://hero');
    expect(within(transcript).getByText('brief.md')).toBeTruthy();
    expect(
      within(transcript).getByText('Use these as the visual direction.'),
    ).toBeTruthy();
    expect(
      within(transcript).queryByText('/Users/test/Desktop/hero.png'),
    ).toBeNull();
    expect(
      within(transcript).queryByText('/Users/test/Documents/brief.md'),
    ).toBeNull();
  });

  it('renders live subagent activity as part of the conversation', () => {
    render(
      <AiChatSpace
        task={{
          ...INITIAL_TASK,
          messages: [
            {
              id: 'message-agent-progress',
              role: 'assistant',
              content: '',
              attachments: [],
              activity: {
                kind: 'agent-progress',
                agents: [
                  { id: 'layout', label: 'Layout agent', status: 'working' },
                  { id: 'content', label: 'Content agent', status: 'working' },
                  { id: 'visual', label: 'Visual agent', status: 'working' },
                ],
              },
            },
          ],
        }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
      />,
    );

    const activity = screen.getByRole('status', {
      name: '3 subagents working',
    });
    expect(within(activity).getByText('Layout agent')).toBeTruthy();
    expect(within(activity).getByText('Content agent')).toBeTruthy();
    expect(within(activity).getByText('Visual agent')).toBeTruthy();
    expect(within(activity).getAllByText('Working')).toHaveLength(3);
  });

  it('shows cancelled subagent activity as stopped instead of finished', () => {
    render(
      <AiChatSpace
        task={{
          ...INITIAL_TASK,
          messages: [
            {
              id: 'message-agent-progress',
              role: 'assistant',
              content: '',
              attachments: [],
              activity: {
                kind: 'agent-progress',
                agents: [
                  { id: 'layout', label: 'Layout agent', status: 'stopped' },
                  { id: 'content', label: 'Content agent', status: 'stopped' },
                ],
              },
            },
          ],
        }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
      />,
    );

    const activity = screen.getByRole('status', { name: 'Flow stopped' });
    expect(within(activity).getAllByText('Stopped')).toHaveLength(2);
    expect(within(activity).queryByText('Done')).toBeNull();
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

  it('keeps newly arriving assistant messages in view', () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    const view = render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
      />,
    );
    scrollIntoView.mockClear();

    view.rerender(
      <AiChatSpace
        task={{
          ...INITIAL_TASK,
          messages: [
            ...INITIAL_TASK.messages,
            {
              id: 'message-live-update',
              role: 'assistant',
              content: 'The next stage is ready.',
              attachments: [],
            },
          ],
        }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
      />,
    );

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'end' });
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
