import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAiFlowDemoRun,
  type AiFlowDemoAgent,
  type AiFlowDemoMessage,
} from '@/features/editor/ai-chat/aiFlowDemoRun';

describe('createAiFlowDemoRun', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs one deterministic conversation and commits the canvas in two stages', async () => {
    const events: string[] = [];
    const messages: AiFlowDemoMessage[] = [];
    const progressUpdates: (readonly AiFlowDemoAgent[])[] = [];
    const playBatch = vi.fn(async (batch: 1 | 2) => {
      events.push(`canvas:${batch}`);
    });
    const run = createAiFlowDemoRun({
      createCanvasSession: () => ({
        playBatch,
        dispose: () => undefined,
      }),
      postMessage: (_taskId, message) => {
        messages.push(message);
        events.push(
          message.activity ? 'message:agents' : `message:${message.content}`,
        );
      },
      updateAgentActivity: (_taskId, _messageId, agents) => {
        progressUpdates.push(agents);
        events.push(
          `agents:${agents.filter((agent) => agent.status === 'done').length}`,
        );
      },
    });

    expect(run.start('task-1')).toBe(true);
    expect(run.start('task-1')).toBe(false);
    expect(run.getState()).toEqual({
      runs: [
        {
          taskId: 'task-1',
          color: '#ef4444',
          cursor: null,
        },
      ],
    });

    await vi.advanceTimersByTimeAsync(8_600);

    expect(playBatch).toHaveBeenCalledTimes(2);
    expect(events).toEqual([
      'message:I’m mapping the request into a clear page structure.',
      'message:I’ll split the layout, content, and visual polish so they can move in parallel.',
      'message:agents',
      'canvas:1',
      'agents:1',
      'message:The first section is on the canvas. I’m tightening the remaining details.',
      'canvas:2',
      'agents:3',
      'message:Done — the test flow added the design to your canvas.',
    ]);
    expect(
      messages.find((message) => message.activity)?.activity?.agents,
    ).toEqual([
      { id: 'layout', label: 'Layout agent', status: 'working' },
      { id: 'content', label: 'Content agent', status: 'working' },
      { id: 'visual', label: 'Visual agent', status: 'working' },
    ]);
    expect(
      progressUpdates.at(-1)?.every((agent) => agent.status === 'done'),
    ).toBe(true);
    expect(run.getState()).toEqual({ runs: [] });
  });

  it('runs several tasks with independent colors and cursor frames', async () => {
    const batchCalls: string[] = [];
    const run = createAiFlowDemoRun({
      createCanvasSession: (taskId) => ({
        playBatch: async (batch, playback) => {
          batchCalls.push(`${taskId}:${batch}`);
          playback.publishCursor({
            point: taskId === 'task-1' ? { x: 10, y: 20 } : { x: 30, y: 40 },
            phase: 'dragging',
            visible: true,
          });
        },
        dispose: () => undefined,
      }),
      postMessage: () => undefined,
      updateAgentActivity: () => undefined,
    });

    expect(run.start('task-1')).toBe(true);
    expect(run.start('task-2')).toBe(true);
    expect(run.getState()).toEqual({
      runs: [
        { taskId: 'task-1', color: '#ef4444', cursor: null },
        { taskId: 'task-2', color: '#2563eb', cursor: null },
      ],
    });

    await vi.advanceTimersByTimeAsync(4_800);

    expect(batchCalls).toEqual(['task-1:1', 'task-2:1']);
    expect(run.getState()).toEqual({
      runs: [
        {
          taskId: 'task-1',
          color: '#ef4444',
          cursor: {
            point: { x: 10, y: 20 },
            phase: 'dragging',
            visible: true,
          },
        },
        {
          taskId: 'task-2',
          color: '#2563eb',
          cursor: {
            point: { x: 30, y: 40 },
            phase: 'dragging',
            visible: true,
          },
        },
      ],
    });

    run.cancel('task-1');

    expect(run.getState().runs.map((presence) => presence.taskId)).toEqual([
      'task-2',
    ]);
  });

  it('stops future work without removing the canvas batch already added', async () => {
    const messages: string[] = [];
    const addedBatches: number[] = [];
    const run = createAiFlowDemoRun({
      createCanvasSession: () => ({
        playBatch: async (batch) => {
          addedBatches.push(batch);
        },
        dispose: () => undefined,
      }),
      postMessage: (_taskId, message) => {
        if (message.content) messages.push(message.content);
      },
      updateAgentActivity: () => undefined,
    });

    run.start('task-1');
    await vi.advanceTimersByTimeAsync(4_800);

    run.cancel('task-1');
    await vi.advanceTimersByTimeAsync(10_000);

    expect(addedBatches).toEqual([1]);
    expect(messages.at(-1)).toBe(
      'Stopped. Changes already added to the canvas were kept.',
    );
    expect(run.getState()).toEqual({ runs: [] });
  });

  it('notifies the UI when the flow starts and finishes', async () => {
    const observed: string[] = [];
    const run = createAiFlowDemoRun({
      createCanvasSession: () => ({
        playBatch: async () => undefined,
        dispose: () => undefined,
      }),
      postMessage: () => undefined,
      updateAgentActivity: () => undefined,
    });
    const unsubscribe = run.subscribe(() => {
      observed.push(run.getState().runs.length === 0 ? 'idle' : 'running');
    });

    run.start('task-1');
    await vi.advanceTimersByTimeAsync(8_600);
    unsubscribe();

    expect(observed).toEqual(['running', 'idle']);
  });

  it('disposes an active flow silently before it can mutate the canvas', async () => {
    const messages: AiFlowDemoMessage[] = [];
    const playBatch = vi.fn(async () => undefined);
    const dispose = vi.fn();
    const run = createAiFlowDemoRun({
      createCanvasSession: () => ({ playBatch, dispose }),
      postMessage: (_taskId, message) => messages.push(message),
      updateAgentActivity: () => undefined,
    });

    run.start('task-1');
    run.dispose();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(messages).toEqual([]);
    expect(playBatch).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledOnce();
    expect(run.getState()).toEqual({ runs: [] });
  });

  it('marks visible agents as stopped when the user cancels their work', async () => {
    const progressUpdates: (readonly AiFlowDemoAgent[])[] = [];
    const run = createAiFlowDemoRun({
      createCanvasSession: () => ({
        playBatch: async () => undefined,
        dispose: () => undefined,
      }),
      postMessage: () => undefined,
      updateAgentActivity: (_taskId, _messageId, agents) => {
        progressUpdates.push(agents);
      },
    });

    run.start('task-1');
    await vi.advanceTimersByTimeAsync(3_000);
    run.cancel('task-1');

    expect(progressUpdates.at(-1)?.map((agent) => agent.status)).toEqual([
      'stopped',
      'stopped',
      'stopped',
    ]);
  });
});
