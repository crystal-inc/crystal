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
}: Readonly<{
  draft?: React.ComponentProps<typeof AiChatSpace>['draft'];
}> = {}) {
  const [task, setTask] = useState<AiTask>(INITIAL_TASK);

  return (
    <AiChatSpace
      draft={draft}
      task={task}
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
  it('records the prompt and starts exactly one Frontier draft', async () => {
    const user = userEvent.setup();
    const start = vi.fn();
    const onRecordPrompt = vi.fn();
    render(
      <AiChatSpace
        task={INITIAL_TASK}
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
    expect(onRecordPrompt).toHaveBeenCalledWith('A pricing page');
    expect(start).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledWith('A pricing page');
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
          start: vi.fn(),
          finish: vi.fn(),
          cancel,
        }}
      />,
    );

    const sections = screen.getByRole('list', { name: 'Planned sections' });
    expect(within(sections).getByText('Hero')).toBeTruthy();
    expect(within(sections).getByText('Pricing table')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Cancel draft' }));
    expect(cancel).toHaveBeenCalledTimes(1);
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
        revision: 1,
        sourceHash: `sha256:${'1'.repeat(64)}`,
      },
      committing: false,
    };

    render(
      <Harness
        draft={{ state: ready, start: vi.fn(), finish, cancel: vi.fn() }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Keep draft' }));
    expect(finish).toHaveBeenCalledOnce();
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
