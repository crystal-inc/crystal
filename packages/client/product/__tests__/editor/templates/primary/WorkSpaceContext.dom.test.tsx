import { useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { useWorkSpaceValue } from '@/features/editor/templates/primary/WorkSpaceContext';

function Harness() {
  const [open, setOpen] = useState(false);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
  });
  const activeTaskId = value.view.kind === 'chat' ? value.view.taskId : null;
  const activeTask =
    activeTaskId === null
      ? null
      : (value.tasks.find((task) => task.id === activeTaskId) ?? null);

  return (
    <>
      <output aria-label='Panel open'>{String(value.open)}</output>
      <output aria-label='Workspace view'>{value.view.kind}</output>
      <output aria-label='Task title'>{activeTask?.title ?? ''}</output>
      <output aria-label='Message count'>
        {String(activeTask?.messages.length ?? 0)}
      </output>
      <button type='button' onClick={value.createTask}>
        New task
      </button>
      <button type='button' onClick={value.showVariables}>
        Variables
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.renameTask(activeTask.id, 'Hero polish');
        }}
      >
        Rename active
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.sendMessage(activeTask.id, 'Tighten spacing');
        }}
      >
        Send
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.removeTask(activeTask.id);
        }}
      >
        Delete active
      </button>
    </>
  );
}

afterEach(cleanup);

describe('useWorkSpaceValue', () => {
  it('creates and opens a task, stores its message, then returns to Variables', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
    expect(screen.getByLabelText('Workspace view').textContent).toBe('chat');
    expect(screen.getByLabelText('Task title').textContent).toBe(
      'Untitled task',
    );

    await user.click(screen.getByRole('button', { name: 'Rename active' }));
    expect(screen.getByLabelText('Task title').textContent).toBe('Hero polish');

    // A send produces TWO entries: the user's turn, plus the assistant bubble
    // the reply streams into — appended up front so the send reads as answered
    // rather than swallowed.
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByLabelText('Message count').textContent).toBe('2');

    await user.click(screen.getByRole('button', { name: 'Delete active' }));
    expect(screen.getByLabelText('Workspace view').textContent).toBe(
      'variables',
    );
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Variables' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('false');
  });
});
