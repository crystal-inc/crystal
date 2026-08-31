import { useState } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';

const INITIAL_TASK: AiTask = {
  id: 'task-1',
  title: 'Untitled task',
  selectedModel: 'claude-sonnet',
  messages: [
    { id: 'message-user', role: 'user', content: 'Make the toolbar tighter' },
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

function Harness({
  initialTask = INITIAL_TASK,
}: Readonly<{ initialTask?: AiTask }> = {}) {
  const [task, setTask] = useState<AiTask>(initialTask);

  return (
    <AiChatSpace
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

afterEach(cleanup);

describe('AiChatSpace', () => {
  it('records and clears a chat prompt without starting design work', async () => {
    const user = userEvent.setup();
    const onRecordPrompt = vi.fn();
    render(
      <AiChatSpace
        task={INITIAL_TASK}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={onRecordPrompt}
      />,
    );
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });

    await user.type(input, 'A pricing page');
    await user.click(screen.getByRole('button', { name: /send/i }));

    expect(onRecordPrompt).toHaveBeenCalledOnce();
    expect(onRecordPrompt).toHaveBeenCalledWith('A pricing page');
    expect(input.value).toBe('');
    expect(screen.queryByRole('region', { name: 'Draft progress' })).toBeNull();
  });

  it('offers only available chat models before a message exists', async () => {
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

  it('locks chat model selection after a message exists', () => {
    render(<Harness />);
    expect(
      screen
        .getByRole('combobox', { name: 'AI model' })
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('presents the transcript without repeating titlebar task controls', () => {
    render(<Harness />);
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();

    const transcript = screen.getByRole('log', { name: 'Conversation' });
    expect(
      within(transcript).getByText('Make the toolbar tighter'),
    ).toBeTruthy();
    expect(
      within(transcript).getByText('I adjusted the spacing.'),
    ).toBeTruthy();
  });

  it('submits safely when scrollIntoView is unavailable', async () => {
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
