import { useState } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiTask } from '@/features/editor/templates/primary/WorkSpaceContext';
import { AiChatSpace } from '@/features/editor/ai-chat';

const INITIAL_TASK: AiTask = {
  id: 'task-1',
  title: 'Untitled task',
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

function Harness() {
  const [task, setTask] = useState<AiTask>(INITIAL_TASK);

  return (
    <AiChatSpace
      task={task}
      onRename={(title) => setTask((current) => ({ ...current, title }))}
      onDuplicate={() => undefined}
      onDelete={() => undefined}
      onSendMessage={(content) =>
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

afterEach(cleanup);

describe('AiChatSpace', () => {
  it('presents a quiet task header and a flat role-specific transcript', () => {
    render(<Harness />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Untitled task' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Actions for Untitled task' }),
    ).toBeTruthy();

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
      userMessage
        .closest('[data-message-role]')
        ?.classList.contains('ml-auto'),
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

  it('renames the task through the actions menu', async () => {
    const user = userEvent.setup();
    render(<Harness />);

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
