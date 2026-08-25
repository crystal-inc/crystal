import { useState, useSyncExternalStore } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiTask } from '@/features/ai-agent/domain/aiTask';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';
import type { LiveDraftStateV1 } from '@/features/live-draft';
import {
  createLiveAgentRun,
  type LiveAgentRun,
} from '@/features/ai-agent/liveAgentRun';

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
      agentRun={undefined}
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

function LiveRunHarness({ run }: Readonly<{ run: LiveAgentRun }>) {
  const state = useSyncExternalStore(run.subscribe, run.getState);
  const [task, setTask] = useState(INITIAL_TASK);
  return (
    <AiChatSpace
      task={task}
      availableModels={AVAILABLE_MODELS}
      onSelectModel={vi.fn()}
      onRecordPrompt={(content) =>
        setTask((current) => ({
          ...current,
          messages: [
            ...current.messages,
            { id: `message-${current.messages.length}`, role: 'user', content },
          ],
        }))
      }
      agentRun={{ state, start: run.start, reset: run.reset }}
    />
  );
}

function RemountingLiveRunHarness({ run }: Readonly<{ run: LiveAgentRun }>) {
  const state = useSyncExternalStore(run.subscribe, run.getState);
  const [visible, setVisible] = useState(true);
  return (
    <>
      <button type='button' onClick={() => setVisible((current) => !current)}>
        Toggle chat
      </button>
      {visible ? (
        <AiChatSpace
          task={{ ...INITIAL_TASK, messages: [] }}
          availableModels={AVAILABLE_MODELS}
          onSelectModel={vi.fn()}
          onRecordPrompt={vi.fn()}
          agentRun={{ state, start: run.start, reset: run.reset }}
        />
      ) : null}
    </>
  );
}

afterEach(cleanup);

describe('AiChatSpace', () => {
  it('navigates a recursive tree and lists only nonterminal direct children', async () => {
    const user = userEvent.setup();
    let finishTree!: () => void;
    const treeMayFinish = new Promise<void>((resolve) => {
      finishTree = resolve;
    });
    const run = createLiveAgentRun({
      transport: {
        async openRun() {
          return {
            async *[Symbol.asyncIterator]() {
              yield { kind: 'run.opened', runId: 'run-tree', rootNodeId: 'root' };
              for (const streamedNode of [
                { id: 'root', parentId: null, label: 'Main agent', status: 'running' },
                { id: 'child', parentId: 'root', label: 'Researcher', status: 'running' },
                { id: 'completed-child', parentId: 'root', label: 'Finished reviewer', status: 'completed' },
                { id: 'grandchild', parentId: 'child', label: 'Deep inspector', status: 'running' },
              ] as const) {
                yield {
                  kind: 'agent.discovered',
                  runId: 'run-tree',
                  node: {
                    ...streamedNode,
                    capabilities: { directInput: false, targetedStop: false },
                  },
                };
              }
              yield {
                kind: 'transcript.upserted',
                runId: 'run-tree',
                nodeId: 'root',
                turnId: 'turn-root',
                phase: 'final',
                item: {
                  kind: 'delegation',
                  id: 'root-delegation',
                  childNodeIds: ['child', 'completed-child'],
                  label: 'Root delegations',
                  status: 'in-progress',
                },
              };
              yield {
                kind: 'transcript.upserted',
                runId: 'run-tree',
                nodeId: 'child',
                turnId: 'turn-child',
                phase: 'final',
                item: {
                  kind: 'delegation',
                  id: 'child-delegation',
                  childNodeIds: ['grandchild'],
                  label: 'Nested delegation',
                  status: 'in-progress',
                },
              };
              await treeMayFinish;
              for (const nodeId of ['grandchild', 'child', 'root'] as const) {
                yield {
                  kind: 'node.status.changed',
                  runId: 'run-tree',
                  nodeId,
                  status: 'completed',
                };
              }
              yield { kind: 'run.terminal', runId: 'run-tree', outcome: 'completed' };
            },
          };
        },
      },
    });
    render(<LiveRunHarness run={run} />);

    await user.type(screen.getByRole('textbox', { name: 'Ask AI' }), 'Delegate deeply');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    const rootActive = await screen.findByRole('list', { name: 'Active agents' });
    expect(within(rootActive).getByRole('button', { name: 'Open active agent Researcher' })).toBeTruthy();
    expect(within(rootActive).queryByText('Finished reviewer')).toBeNull();
    expect(within(rootActive).queryByText('Deep inspector')).toBeNull();

    await user.click(within(rootActive).getByRole('button', { name: 'Open active agent Researcher' }));
    expect(screen.getByRole('button', { name: 'Back to Main agent' })).toBeTruthy();
    const nestedActive = screen.getByRole('list', { name: 'Active agents' });
    expect(within(nestedActive).getByRole('button', { name: 'Open active agent Deep inspector' })).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Stop Researcher' }).disabled,
    ).toBe(true);

    finishTree();
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: 'Active agents' })).toBeNull(),
    );
    await user.click(screen.getByRole('button', { name: 'Back to Main agent' }));
    expect(screen.getByRole('button', { name: 'Open Finished reviewer' })).toBeTruthy();
  });

  it('keeps consuming descendant work while the chat panel is hidden and remounted', async () => {
    const user = userEvent.setup();
    let publishChild!: () => void;
    const childMayPublish = new Promise<void>((resolve) => {
      publishChild = resolve;
    });
    let finishRun!: () => void;
    const runMayFinish = new Promise<void>((resolve) => {
      finishRun = resolve;
    });
    let transportSignal!: AbortSignal;
    const run = createLiveAgentRun({
      transport: {
        async openRun(_input, signal) {
          transportSignal = signal;
          return {
            async *[Symbol.asyncIterator]() {
              yield { kind: 'run.opened', runId: 'run-hidden', rootNodeId: 'root' };
              yield {
                kind: 'agent.discovered',
                runId: 'run-hidden',
                node: {
                  id: 'root',
                  parentId: null,
                  label: 'Main agent',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: false },
                },
              };
              await childMayPublish;
              yield {
                kind: 'agent.discovered',
                runId: 'run-hidden',
                node: {
                  id: 'child',
                  parentId: 'root',
                  label: 'Background child',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: false },
                },
              };
              yield {
                kind: 'transcript.upserted',
                runId: 'run-hidden',
                nodeId: 'root',
                turnId: 'turn-root',
                phase: 'final',
                item: {
                  kind: 'delegation',
                  id: 'delegation-hidden',
                  childNodeIds: ['child'],
                  label: 'Background delegation',
                  status: 'in-progress',
                },
              };
              await runMayFinish;
              for (const nodeId of ['child', 'root'] as const) {
                yield {
                  kind: 'node.status.changed',
                  runId: 'run-hidden',
                  nodeId,
                  status: 'completed',
                };
              }
              yield { kind: 'run.terminal', runId: 'run-hidden', outcome: 'completed' };
            },
          };
        },
      },
    });
    render(<RemountingLiveRunHarness run={run} />);

    await user.type(screen.getByRole('textbox', { name: 'Ask AI' }), 'Keep running');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.click(screen.getByRole('button', { name: 'Toggle chat' }));
    publishChild();
    await waitFor(() => expect(run.getState()).toMatchObject({
      kind: 'running',
      projection: { nodes: { child: { parentId: 'root' } } },
    }));

    expect(transportSignal.aborted).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Toggle chat' }));
    expect(await screen.findByRole('button', { name: 'Open active agent Background child' })).toBeTruthy();
    finishRun();
  });

  it('sends Stop only for the selected node when its adapter exposes targeted control', async () => {
    const user = userEvent.setup();
    const stop = vi.fn(() => true);
    render(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
        agentRun={{
          state: {
            kind: 'running',
            projection: {
              runId: 'run-stop',
              rootNodeId: 'root',
              diagnostics: [],
              nodes: {
                root: {
                  id: 'root',
                  parentId: null,
                  label: 'Main agent',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: true },
                  transcript: [{
                    kind: 'delegation',
                    id: 'delegation-stop',
                    childNodeIds: ['child', 'terminal-child'],
                    label: 'Delegated work',
                    status: 'in-progress',
                  }],
                },
                child: {
                  id: 'child',
                  parentId: 'root',
                  label: 'Researcher',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: true },
                  transcript: [],
                },
                'terminal-child': {
                  id: 'terminal-child',
                  parentId: 'root',
                  label: 'Finished researcher',
                  status: 'completed',
                  capabilities: { directInput: false, targetedStop: true },
                  transcript: [],
                },
              },
            },
          },
          start: vi.fn(() => false),
          reset: vi.fn(),
          stop,
        }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Open Researcher' }));
    await user.click(screen.getByRole('button', { name: 'Stop Researcher' }));

    expect(stop).toHaveBeenCalledExactlyOnceWith('child');

    await user.click(screen.getByRole('button', { name: 'Back to Main agent' }));
    await user.click(screen.getByRole('button', { name: 'Open Finished researcher' }));
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Stop Finished researcher' }).disabled,
    ).toBe(true);

    cleanup();
    render(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
        agentRun={{
          state: {
            kind: 'failed',
            message: 'Agent run failed. Try again.',
            projection: {
              runId: 'run-failed',
              rootNodeId: 'failed-root',
              diagnostics: [],
              nodes: {
                'failed-root': {
                  id: 'failed-root',
                  parentId: null,
                  label: 'Disconnected agent',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: true },
                  transcript: [],
                },
              },
            },
          },
          start: vi.fn(() => false),
          reset: vi.fn(),
          stop,
        }}
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Stop Disconnected agent' }).disabled,
    ).toBe(true);
  });

  it('opens one streamed native child in the existing pane and preserves the root draft', async () => {
    const user = userEvent.setup();
    let completeChild!: () => void;
    const childMayComplete = new Promise<void>((resolve) => {
      completeChild = resolve;
    });
    const openRun = vi.fn(async () => ({
      async *[Symbol.asyncIterator]() {
        yield { kind: 'run.opened', runId: 'run-1', rootNodeId: 'node-root' };
        yield {
          kind: 'agent.discovered',
          runId: 'run-1',
          node: {
            id: 'node-root',
            parentId: null,
            label: 'Main agent',
            status: 'running',
            capabilities: { directInput: true, targetedStop: false },
          },
        };
        yield {
          kind: 'transcript.upserted',
          runId: 'run-1',
          nodeId: 'node-root',
          turnId: 'turn-root',
          phase: 'final',
          item: {
            kind: 'message',
            id: 'item-root-before',
            role: 'assistant',
            content: 'Root before delegation',
          },
        };
        yield {
          kind: 'agent.discovered',
          runId: 'run-1',
          node: {
            id: 'node-child',
            parentId: 'node-root',
            label: 'Researcher',
            status: 'running',
            capabilities: { directInput: false, targetedStop: false },
          },
        };
        yield {
          kind: 'transcript.upserted',
          runId: 'run-1',
          nodeId: 'node-root',
          turnId: 'turn-root',
          phase: 'final',
          item: {
            kind: 'delegation',
            id: 'item-delegation',
            childNodeIds: ['node-child'],
            label: 'Delegated to Researcher',
            status: 'in-progress',
          },
        };
        await childMayComplete;
        yield {
          kind: 'transcript.upserted',
          runId: 'run-1',
          nodeId: 'node-root',
          turnId: 'turn-root',
          phase: 'final',
          item: {
            kind: 'message',
            id: 'item-root-after',
            role: 'assistant',
            content: 'Root after delegation',
          },
        };
        yield {
          kind: 'transcript.upserted',
          runId: 'run-1',
          nodeId: 'node-child',
          turnId: 'turn-child',
          phase: 'final',
          item: {
            kind: 'message',
            id: 'item-child-output',
            role: 'assistant',
            content: 'Child-only terminal output',
          },
        };
        yield {
          kind: 'transcript.upserted',
          runId: 'run-1',
          nodeId: 'node-child',
          turnId: 'turn-child',
          phase: 'final',
          item: {
            kind: 'activity',
            id: 'item-child-activity',
            label: 'Inspected toolbar files',
            status: 'completed',
          },
        };
        yield {
          kind: 'turn.terminal',
          runId: 'run-1',
          nodeId: 'node-child',
          turnId: 'turn-child',
          outcome: 'completed',
        };
        yield {
          kind: 'turn.terminal',
          runId: 'run-1',
          nodeId: 'node-root',
          turnId: 'turn-root',
          outcome: 'completed',
        };
        yield {
          kind: 'transcript.upserted',
          runId: 'run-1',
          nodeId: 'node-root',
          turnId: 'turn-root',
          phase: 'final',
          item: {
            kind: 'delegation',
            id: 'item-delegation',
            childNodeIds: ['node-child'],
            label: 'Delegated to Researcher',
            status: 'completed',
          },
        };
        yield { kind: 'run.terminal', runId: 'run-1', outcome: 'completed' };
      },
    }));
    const run = createLiveAgentRun({
      transport: { openRun },
    });
    render(<LiveRunHarness run={run} />);

    await user.clear(screen.getByRole('textbox', { name: 'Ask AI' }));
    await user.type(screen.getByRole('textbox', { name: 'Ask AI' }), 'Start native work');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    const delegation = await screen.findByRole('button', {
      name: 'Open Researcher',
    });
    expect(openRun).toHaveBeenCalledWith({
      model: 'claude-sonnet',
      prompt: 'Start native work',
    }, expect.any(AbortSignal));
    expect(within(delegation.parentElement!).getByText('In progress')).toBeTruthy();
    completeChild();
    await waitFor(() =>
      expect(within(delegation.parentElement!).getByText('Completed')).toBeTruthy(),
    );
    const rootLog = screen.getByRole('log', { name: 'Conversation' });
    expect(rootLog.textContent).toMatch(
      /Root before delegation.*Delegated to Researcher.*Root after delegation/,
    );
    expect(rootLog.textContent).not.toContain('Child-only terminal output');

    const composer = screen.getByRole<HTMLTextAreaElement>('textbox', {
      name: 'Ask AI',
    });
    await waitFor(() => expect(composer.disabled).toBe(false));
    await user.type(composer, 'Unsent root follow-up');
    await user.click(delegation);

    expect(screen.getByRole('log', { name: 'Conversation' }).textContent).toContain(
      'Child-only terminal output',
    );
    expect(screen.getByText('Inspected toolbar files')).toBeTruthy();
    expect(composer.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Back to Main agent' }));
    expect(screen.getByRole('log', { name: 'Conversation' }).textContent).not.toContain(
      'Child-only terminal output',
    );
    expect(composer.value).toBe('Unsent root follow-up');
  });

  it('records the prompt and starts exactly one Frontier draft', async () => {
    const user = userEvent.setup();
    const start = vi.fn(() => true);
    const startAgentRun = vi.fn(() => true);
    const onRecordPrompt = vi.fn();
    render(
      <AiChatSpace
        agentRun={{
          state: { kind: 'idle' },
          start: startAgentRun,
          reset: vi.fn(),
        }}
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
    expect(onRecordPrompt).toHaveBeenCalledWith('A pricing page');
    expect(start).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledWith('A pricing page', 'claude-sonnet');
    expect(startAgentRun).not.toHaveBeenCalled();
  });

  it('shows a failed accepted prompt and lets the user reset the run for retry', async () => {
    const user = userEvent.setup();
    const reset = vi.fn();
    render(
      <AiChatSpace
        task={{
          ...INITIAL_TASK,
          messages: [{
            id: 'failed-prompt',
            role: 'user',
            content: 'The accepted prompt',
          }],
        }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
        agentRun={{
          state: {
            kind: 'failed',
            projection: null,
            message: 'Install the selected provider CLI, then retry.',
          },
          start: vi.fn(() => false),
          reset,
        }}
      />,
    );

    expect(screen.getByText('The accepted prompt')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(
      'Install the selected provider CLI, then retry.',
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledOnce();
  });

  it('shows sanitized provider diagnostics in the current chat without raw payload fields', () => {
    render(
      <AiChatSpace
        task={{ ...INITIAL_TASK, messages: [] }}
        availableModels={AVAILABLE_MODELS}
        onSelectModel={vi.fn()}
        onRecordPrompt={vi.fn()}
        agentRun={{
          state: {
            kind: 'running',
            projection: {
              runId: 'run-diagnostic',
              rootNodeId: 'root-diagnostic',
              diagnostics: [{
                level: 'warning',
                code: 'codex.targeted-stop-unavailable',
                message: 'Update Codex CLI to enable exact targeted Stop.',
              }],
              nodes: {
                'root-diagnostic': {
                  id: 'root-diagnostic',
                  parentId: null,
                  label: 'Main agent',
                  status: 'running',
                  capabilities: { directInput: false, targetedStop: false },
                  transcript: [],
                },
              },
            },
          },
          start: vi.fn(() => false),
          reset: vi.fn(),
        }}
      />,
    );

    expect(screen.getByRole('status', { name: 'Agent diagnostics' }).textContent)
      .toContain('Update Codex CLI to enable exact targeted Stop.');
    expect(document.body.textContent).not.toMatch(/stdout|stderr|credential|token|account/i);
  });

  it('keeps the accepted prompt when the stream fails after discovering an empty root', async () => {
    const user = userEvent.setup();
    const run = createLiveAgentRun({
      transport: {
        async openRun() {
          return {
            async *[Symbol.asyncIterator]() {
              yield {
                kind: 'run.opened',
                runId: 'run-partial',
                rootNodeId: 'root-partial',
              };
              yield {
                kind: 'agent.discovered',
                runId: 'run-partial',
                node: {
                  id: 'root-partial',
                  parentId: null,
                  label: 'Main agent',
                  status: 'running',
                  capabilities: { directInput: true, targetedStop: false },
                },
              };
            },
          };
        },
      },
    });
    render(<LiveRunHarness run={run} />);

    const composer = screen.getByRole('textbox', { name: 'Ask AI' });
    await user.clear(composer);
    await user.type(composer, 'Accepted before the stream failed');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    await screen.findByRole('alert');
    expect(screen.getByRole('log', { name: 'Conversation' }).textContent).toContain(
      'Accepted before the stream failed',
    );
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
        agentRun={undefined}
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
  ])('keeps submission enabled in $kind state', (state) => {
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
