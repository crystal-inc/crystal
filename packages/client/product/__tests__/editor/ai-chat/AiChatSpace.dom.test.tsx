import { useState } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/editor/templates/primary/WorkSpaceContext';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';
import type { LiveDraftStateV1 } from '@/features/live-draft';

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

function Harness({
  draft,
}: Readonly<{ draft?: React.ComponentProps<typeof AiChatSpace>['draft'] }> = {}) {
  const [task, setTask] = useState<AiTask>(INITIAL_TASK);

  return (
    <AiChatSpace
      draft={draft}
      task={task}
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
  it('starts a draft from the panel input and records the prompt in the transcript', async () => {
    const user = userEvent.setup();
    const start = vi.fn();
    render(
      <Harness
        draft={{ state: { kind: 'idle' }, start, cancel: () => undefined }}
      />,
    );

    await user.type(
      screen.getByRole('textbox', { name: 'Ask AI' }),
      'A pricing page{Enter}',
    );

    // Both: the draft acts on the prompt, and the conversation keeps the record of
    // what was asked.
    expect(start).toHaveBeenCalledWith('A pricing page');
    expect(
      within(screen.getByRole('log', { name: 'Conversation' })).getByText(
        'A pricing page',
      ),
    ).toBeTruthy();
  });

  it('reports the planned sections and lets a running draft be cancelled', async () => {
    const user = userEvent.setup();
    const cancel = vi.fn();
    const drafting: LiveDraftStateV1 = {
      kind: 'drafting',
      committing: false,
      slots: [
        { sectionId: 's1', intent: 'Hero', complete: true },
        { sectionId: 's2', intent: 'Pricing table', complete: false },
      ],
    };
    render(
      <Harness draft={{ state: drafting, start: vi.fn(), cancel }} />,
    );

    const sections = screen.getByRole('list', { name: 'Planned sections' });
    expect(within(sections).getByText('Hero')).toBeTruthy();
    expect(within(sections).getByText('Pricing table')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Cancel draft' }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('is chat only when the build cannot run a draft', () => {
    render(<Harness />);

    expect(screen.queryByRole('region', { name: 'Draft progress' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask AI' })).toBeTruthy();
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
