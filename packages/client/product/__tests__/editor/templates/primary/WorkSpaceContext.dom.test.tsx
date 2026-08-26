import { useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';
import { useWorkSpaceValue } from '@/features/editor/templates/primary/WorkSpaceContext';
import type { AgentModelSummary } from '@repo/api-contracts';

const ATTACHMENT: AiAttachmentRef = {
  id: 'attachment-hero',
  path: '/tmp/hero.png',
  name: 'hero.png',
  kind: 'image',
};

const MODELS: readonly AgentModelSummary[] = [
  { id: 'claude-sonnet', displayName: 'Claude Sonnet' },
  { id: 'claude-opus', displayName: 'Claude Opus' },
];

function Harness({
  models = MODELS,
}: {
  models?: readonly AgentModelSummary[];
}) {
  const [open, setOpen] = useState(false);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels: models,
  });
  const activeTaskId = value.view.kind === 'chat' ? value.view.taskId : null;
  const activeTask =
    activeTaskId === null
      ? null
      : (value.tasks.find((task) => task.id === activeTaskId) ?? null);
  const selectedTaskId =
    activeTask?.id ??
    (value.view.kind === 'new-task' ? value.view.composerId : null);
  const selectedModel =
    activeTask?.selectedModel ??
    (value.view.kind === 'new-task' ? value.view.selectedModel : '');

  return (
    <>
      <output aria-label='Panel open'>{String(value.open)}</output>
      <output aria-label='Workspace view'>{value.view.kind}</output>
      <output aria-label='Task count'>{String(value.tasks.length)}</output>
      <output aria-label='Task title'>{activeTask?.title ?? ''}</output>
      <output aria-label='Message count'>
        {String(activeTask?.messages.length ?? 0)}
      </output>
      <output aria-label='Latest message'>
        {activeTask?.messages.at(-1)?.content ?? ''}
      </output>
      <output aria-label='Latest attachment count'>
        {String(activeTask?.messages.at(-1)?.attachments.length ?? 0)}
      </output>
      <output aria-label='Latest attachment name'>
        {activeTask?.messages.at(-1)?.attachments.at(-1)?.name ?? ''}
      </output>
      <output aria-label='Latest agent statuses'>
        {activeTask?.messages
          .at(-1)
          ?.activity?.agents.map((agent) => agent.status)
          .join(',') ?? ''}
      </output>
      <output aria-label='Selected model'>{selectedModel}</output>
      <output aria-label='Task models'>
        {value.tasks.map((task) => task.selectedModel).join(',')}
      </output>
      <button type='button' onClick={value.createTask}>
        New task
      </button>
      <button
        type='button'
        onClick={() => value.createTaskFromPrompt('Build from the canvas')}
      >
        New task from canvas
      </button>
      <button
        type='button'
        onClick={() => value.createTaskFromPrompt('', [ATTACHMENT])}
      >
        Send attachment only
      </button>
      <button type='button' onClick={value.showTokens}>
        Tokens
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
          if (!activeTask) {
            value.createTaskFromPrompt('Tighten spacing');
            return;
          }
          value.recordPrompt(activeTask.id, 'Tighten spacing', [ATTACHMENT]);
        }}
      >
        Send
      </button>
      <button
        type='button'
        onClick={() => {
          if (selectedTaskId)
            value.selectTaskModel(selectedTaskId, 'claude-opus');
        }}
      >
        Select Opus
      </button>
      <button
        type='button'
        onClick={() => {
          if (selectedTaskId)
            value.selectTaskModel(selectedTaskId, 'claude-sonnet');
        }}
      >
        Select Sonnet
      </button>
      <button
        type='button'
        onClick={() => {
          if (selectedTaskId)
            value.selectTaskModel(selectedTaskId, 'missing-model');
        }}
      >
        Select unavailable
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.duplicateTask(activeTask.id);
        }}
      >
        Duplicate active
      </button>
      <button
        type='button'
        onClick={() => {
          if (activeTask) value.removeTask(activeTask.id);
        }}
      >
        Delete active
      </button>
      <button
        type='button'
        onClick={() => {
          if (!activeTask) return;
          value.recordAssistantMessage(activeTask.id, {
            id: 'agent-progress',
            content: '',
            activity: {
              kind: 'agent-progress',
              agents: [
                { id: 'layout', label: 'Layout agent', status: 'working' },
                { id: 'visual', label: 'Visual agent', status: 'working' },
              ],
            },
          });
        }}
      >
        Post agent progress
      </button>
      <button
        type='button'
        onClick={() => {
          if (!activeTask) return;
          value.updateAgentActivity(activeTask.id, 'agent-progress', [
            { id: 'layout', label: 'Layout agent', status: 'done' },
            { id: 'visual', label: 'Visual agent', status: 'done' },
          ]);
        }}
      >
        Finish agents
      </button>
    </>
  );
}

afterEach(cleanup);

describe('useWorkSpaceValue', () => {
  it('opens an unsaved composer without adding a task', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
    expect(screen.getByLabelText('Workspace view').textContent).toBe(
      'new-task',
    );
    expect(screen.getByLabelText('Task count').textContent).toBe('0');
    expect(screen.getByLabelText('Task title').textContent).toBe('');
  });

  it('creates a new task together with its submitted canvas prompt', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(
      screen.getByRole('button', { name: 'New task from canvas' }),
    );

    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
    expect(screen.getByLabelText('Workspace view').textContent).toBe('chat');
    expect(screen.getByLabelText('Message count').textContent).toBe('1');
    expect(screen.getByLabelText('Latest message').textContent).toBe(
      'Build from the canvas',
    );
  });

  it('creates a pending task when its first submission is only an attachment', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    await user.click(
      screen.getByRole('button', { name: 'Send attachment only' }),
    );

    expect(screen.getByLabelText('Workspace view').textContent).toBe('chat');
    expect(screen.getByLabelText('Task count').textContent).toBe('1');
    expect(screen.getByLabelText('Message count').textContent).toBe('1');
    expect(screen.getByLabelText('Latest message').textContent).toBe('');
    expect(screen.getByLabelText('Latest attachment count').textContent).toBe(
      '1',
    );
    expect(screen.getByLabelText('Latest attachment name').textContent).toBe(
      'hero.png',
    );
  });

  it('saves the pending composer with its first prompt, then returns to Tokens', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');
    expect(screen.getByLabelText('Workspace view').textContent).toBe(
      'new-task',
    );
    expect(screen.getByLabelText('Task count').textContent).toBe('0');

    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByLabelText('Workspace view').textContent).toBe('chat');
    expect(screen.getByLabelText('Task count').textContent).toBe('1');
    expect(screen.getByLabelText('Task title').textContent).toBe(
      'Untitled task',
    );
    expect(screen.getByLabelText('Message count').textContent).toBe('1');
    expect(screen.getByLabelText('Latest message').textContent).toBe(
      'Tighten spacing',
    );

    await user.click(screen.getByRole('button', { name: 'Rename active' }));
    expect(screen.getByLabelText('Task title').textContent).toBe('Hero polish');

    // Recording a prompt only appends the user's request; Frontier owns the AI run.
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByLabelText('Message count').textContent).toBe('2');
    expect(screen.getByLabelText('Latest message').textContent).toBe(
      'Tighten spacing',
    );
    expect(screen.getByLabelText('Latest attachment count').textContent).toBe(
      '1',
    );
    expect(screen.getByLabelText('Latest attachment name').textContent).toBe(
      'hero.png',
    );

    await user.click(screen.getByRole('button', { name: 'Delete active' }));
    expect(screen.getByLabelText('Workspace view').textContent).toBe('tokens');
    expect(screen.getByLabelText('Panel open').textContent).toBe('true');

    await user.click(screen.getByRole('button', { name: 'Tokens' }));
    expect(screen.getByLabelText('Panel open').textContent).toBe('false');
  });

  it('defaults to the first available model, permits only an available pre-message change, and duplicates it', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'New task' }));
    expect(screen.getByLabelText('Selected model').textContent).toBe(
      'claude-sonnet',
    );

    await user.click(
      screen.getByRole('button', { name: 'Select unavailable' }),
    );
    expect(screen.getByLabelText('Selected model').textContent).toBe(
      'claude-sonnet',
    );

    await user.click(screen.getByRole('button', { name: 'Select Opus' }));
    expect(screen.getByLabelText('Selected model').textContent).toBe(
      'claude-opus',
    );
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.click(screen.getByRole('button', { name: 'Duplicate active' }));
    expect(screen.getByLabelText('Task models').textContent).toBe(
      'claude-opus,claude-opus',
    );

    await user.click(screen.getByRole('button', { name: 'Select Sonnet' }));
    expect(screen.getByLabelText('Selected model').textContent).toBe(
      'claude-opus',
    );
  });

  it('does not create a task when no model is available', async () => {
    const user = userEvent.setup();
    render(<Harness models={[]} />);

    await user.click(screen.getByRole('button', { name: 'New task' }));

    expect(screen.getByLabelText('Workspace view').textContent).toBe('tokens');
    expect(screen.getByLabelText('Task models').textContent).toBe('');
  });

  it('stores an assistant activity message and updates it in place', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole('button', { name: 'New task from canvas' }),
    );

    await user.click(
      screen.getByRole('button', { name: 'Post agent progress' }),
    );
    expect(screen.getByLabelText('Message count').textContent).toBe('2');
    expect(screen.getByLabelText('Latest agent statuses').textContent).toBe(
      'working,working',
    );

    await user.click(screen.getByRole('button', { name: 'Finish agents' }));
    expect(screen.getByLabelText('Message count').textContent).toBe('2');
    expect(screen.getByLabelText('Latest agent statuses').textContent).toBe(
      'done,done',
    );
  });
});
