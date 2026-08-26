import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAiFlowDemoRun,
  type AiFlowCursorFrame,
  type AiFlowDemoAgent,
  type AiFlowDemoCanvasPlayback,
  type AiFlowDemoMessage,
  type AiFlowSubagentDescriptor,
} from '@/features/editor/ai-chat/aiFlowDemoRun';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('createAiFlowDemoRun', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts one independent working presence and canvas session per subagent', async () => {
    const descriptors: AiFlowSubagentDescriptor[] = [];
    const plays = new Map<string, ReturnType<typeof deferred<void>>>();
    const playbacks = new Map<string, AiFlowDemoCanvasPlayback>();
    const run = createAiFlowDemoRun({
      createCanvasSession: (descriptor) => {
        descriptors.push(descriptor.subagent);
        const play = deferred();
        plays.set(descriptor.subagent.id, play);
        return {
          play: async (playback) => {
            playbacks.set(descriptor.subagent.id, playback);
            await play.promise;
          },
          dispose: () => undefined,
        };
      },
      postMessage: () => undefined,
      updateAgentActivity: () => undefined,
    });

    expect(run.start('task-1')).toBe(true);
    expect(run.start('task-1')).toBe(false);
    expect(descriptors.map((descriptor) => descriptor.id)).toEqual([
      'layout',
      'content',
      'visual',
    ]);
    expect(run.getState()).toEqual({
      runningTaskIds: ['task-1'],
      presences: [
        expect.objectContaining({
          taskId: 'task-1',
          subagentId: 'layout',
          color: '#2F6BFF',
          status: 'working',
        }),
        expect.objectContaining({
          taskId: 'task-1',
          subagentId: 'content',
          color: '#8B5CF6',
          status: 'working',
        }),
        expect.objectContaining({
          taskId: 'task-1',
          subagentId: 'visual',
          color: '#F97316',
          status: 'working',
        }),
      ],
    });

    await vi.advanceTimersByTimeAsync(4_800);
    expect([...playbacks.keys()]).toEqual(['layout', 'content', 'visual']);

    const frame: AiFlowCursorFrame = {
      point: { x: 10, y: 20 },
      phase: 'dragging',
      visible: true,
    };
    playbacks.get('content')!.publishCursor(frame);
    expect(run.getState().presences).toEqual([
      expect.objectContaining({ subagentId: 'layout', cursor: null }),
      expect.objectContaining({ subagentId: 'content', cursor: frame }),
      expect.objectContaining({ subagentId: 'visual', cursor: null }),
    ]);

    for (const play of plays.values()) play.resolve(undefined);
    await vi.runAllTimersAsync();
    expect(run.getState()).toEqual({ runningTaskIds: [], presences: [] });
  });

  it('retains only a failed subagent as stopped while its siblings complete', async () => {
    const plays = new Map<string, ReturnType<typeof deferred<void>>>();
    const progressUpdates: (readonly AiFlowDemoAgent[])[] = [];
    const messages: AiFlowDemoMessage[] = [];
    const run = createAiFlowDemoRun({
      createCanvasSession: ({ subagent }) => {
        const play = deferred();
        plays.set(subagent.id, play);
        return { play: () => play.promise, dispose: () => undefined };
      },
      postMessage: (_taskId, message) => messages.push(message),
      updateAgentActivity: (_taskId, _messageId, agents) =>
        progressUpdates.push(agents),
    });

    run.start('task-1');
    await vi.advanceTimersByTimeAsync(4_800);
    plays.get('content')!.reject(new Error('content failed'));
    plays.get('layout')!.resolve(undefined);
    plays.get('visual')!.resolve(undefined);
    await vi.runAllTimersAsync();

    expect(run.getState()).toEqual({
      runningTaskIds: [],
      presences: [
        expect.objectContaining({
          taskId: 'task-1',
          subagentId: 'content',
          color: '#8B5CF6',
          status: 'stopped',
          cursor: null,
        }),
      ],
    });
    expect(progressUpdates.at(-1)).toEqual([
      expect.objectContaining({ id: 'layout', status: 'done' }),
      expect.objectContaining({ id: 'content', status: 'stopped' }),
      expect.objectContaining({ id: 'visual', status: 'done' }),
    ]);
    expect(messages.map((message) => message.content)).not.toContain(
      'Done — the test flow added the design to your canvas.',
    );
    expect(messages.at(-1)?.content).toBe(
      'The test flow finished with some changes that could not be added to the canvas.',
    );
  });

  it('keeps different task runs independent when one is cancelled', async () => {
    const playbacks = new Map<string, AiFlowDemoCanvasPlayback>();
    const run = createAiFlowDemoRun({
      createCanvasSession: ({ taskId, subagent }) => ({
        play: (playback) => {
          playbacks.set(`${taskId}:${subagent.id}`, playback);
          return new Promise<void>(() => undefined);
        },
        dispose: () => undefined,
      }),
      postMessage: () => undefined,
      updateAgentActivity: () => undefined,
    });

    expect(run.start('task-1')).toBe(true);
    expect(run.start('task-2')).toBe(true);
    await vi.advanceTimersByTimeAsync(4_800);

    expect(run.getState().runningTaskIds).toEqual(['task-1', 'task-2']);
    expect(
      run.getState().presences.filter(({ taskId }) => taskId === 'task-1'),
    ).toHaveLength(3);
    expect(
      run.getState().presences.filter(({ taskId }) => taskId === 'task-2'),
    ).toHaveLength(3);

    run.cancel('task-1');

    expect(run.getState().runningTaskIds).toEqual(['task-2']);
    expect(
      run.getState().presences.filter(({ taskId }) => taskId === 'task-1'),
    ).toEqual([
      expect.objectContaining({ subagentId: 'layout', status: 'stopped' }),
      expect.objectContaining({ subagentId: 'content', status: 'stopped' }),
      expect.objectContaining({ subagentId: 'visual', status: 'stopped' }),
    ]);
    expect(
      run.getState().presences.filter(({ taskId }) => taskId === 'task-2'),
    ).toEqual([
      expect.objectContaining({ subagentId: 'layout', status: 'working' }),
      expect.objectContaining({ subagentId: 'content', status: 'working' }),
      expect.objectContaining({ subagentId: 'visual', status: 'working' }),
    ]);
    expect(playbacks.get('task-1:layout')!.signal.aborted).toBe(true);
    expect(playbacks.get('task-2:layout')!.signal.aborted).toBe(false);

    const taskTwoFrame: AiFlowCursorFrame = {
      point: { x: 90, y: 120 },
      phase: 'dragging',
      visible: true,
    };
    playbacks.get('task-2:layout')!.publishCursor(taskTwoFrame);
    expect(
      run
        .getState()
        .presences.find(
          ({ taskId, subagentId }) =>
            taskId === 'task-2' && subagentId === 'layout',
        )?.cursor,
    ).toEqual(taskTwoFrame);

    run.cancel('task-2');
  });

  it('cancels unfinished sessions, retains them as stopped, and replaces them on a new run', async () => {
    const disposes = vi.fn();
    const plays = new Map<string, ReturnType<typeof deferred<void>>>();
    const run = createAiFlowDemoRun({
      createCanvasSession: ({ subagent }) => {
        const play = deferred();
        plays.set(subagent.id, play);
        return { play: () => play.promise, dispose: disposes };
      },
      postMessage: () => undefined,
      updateAgentActivity: () => undefined,
    });

    run.start('task-1');
    await vi.advanceTimersByTimeAsync(4_800);
    plays.get('layout')!.resolve(undefined);
    await vi.runAllTimersAsync();
    run.cancel('task-1');
    expect(run.getState()).toEqual({
      runningTaskIds: [],
      presences: [
        expect.objectContaining({ subagentId: 'content', status: 'stopped' }),
        expect.objectContaining({ subagentId: 'visual', status: 'stopped' }),
      ],
    });
    expect(disposes).toHaveBeenCalledTimes(3);

    expect(run.start('task-1')).toBe(true);
    expect(run.getState().presences).toEqual([
      expect.objectContaining({ subagentId: 'layout', status: 'working' }),
      expect.objectContaining({ subagentId: 'content', status: 'working' }),
      expect.objectContaining({ subagentId: 'visual', status: 'working' }),
    ]);
  });

  it('disposes all subagent sessions silently', async () => {
    const dispose = vi.fn();
    const play = vi.fn(async () => undefined);
    const messages: AiFlowDemoMessage[] = [];
    const run = createAiFlowDemoRun({
      createCanvasSession: () => ({ play, dispose }),
      postMessage: (_taskId, message) => messages.push(message),
      updateAgentActivity: () => undefined,
    });

    run.start('task-1');
    run.dispose();
    await vi.runAllTimersAsync();

    expect(dispose).toHaveBeenCalledTimes(3);
    expect(play).not.toHaveBeenCalled();
    expect(messages).toEqual([]);
    expect(run.getState()).toEqual({ runningTaskIds: [], presences: [] });
  });

  it('accepts a setup failure after reserving the task and reports the existing failure copy', () => {
    const dispose = vi.fn();
    const messages: AiFlowDemoMessage[] = [];
    const setupOrder: string[] = [];
    let attempts = 0;
    const run = createAiFlowDemoRun({
      createCanvasSession: () => {
        setupOrder.push('create canvas');
        attempts += 1;
        if (attempts === 2) throw new Error('setup failed');
        return { play: async () => undefined, dispose };
      },
      postMessage: (_taskId, message) => {
        setupOrder.push('post failure');
        messages.push(message);
      },
      updateAgentActivity: () => undefined,
    });

    expect(
      run.start('task-1', () => {
        setupOrder.push('accepted');
        expect(run.start('task-1')).toBe(false);
      }),
    ).toBe(true);
    expect(setupOrder).toEqual([
      'accepted',
      'create canvas',
      'create canvas',
      'post failure',
    ]);
    expect(dispose).toHaveBeenCalledOnce();
    expect(messages.at(-1)?.content).toBe(
      'The test flow stopped because the canvas could not be updated.',
    );
    expect(run.getState()).toEqual({ runningTaskIds: [], presences: [] });
  });
});
