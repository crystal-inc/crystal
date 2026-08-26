import type { AiChatAgentActivity } from '@/features/ai-agent/domain/aiTask';

export type AiFlowDemoAgent = AiChatAgentActivity['agents'][number];

export interface AiFlowDemoMessage {
  readonly id: string;
  readonly content: string;
  readonly activity?: AiChatAgentActivity;
}

export interface AiFlowCursorPoint {
  readonly x: number;
  readonly y: number;
}

export type AiFlowCursorPhase =
  | 'moving'
  | 'pressed'
  | 'dragging'
  | 'released';

export interface AiFlowCursorFrame {
  readonly point: AiFlowCursorPoint;
  readonly phase: AiFlowCursorPhase;
  readonly visible: boolean;
}

export interface AiFlowTaskPresence {
  readonly taskId: string;
  readonly color: string;
  readonly cursor: AiFlowCursorFrame | null;
}

export interface AiFlowDemoState {
  readonly runs: readonly AiFlowTaskPresence[];
}

export interface AiFlowDemoCanvasPlayback {
  readonly signal: AbortSignal;
  publishCursor(frame: AiFlowCursorFrame): void;
}

export interface AiFlowDemoCanvasSession {
  playBatch(
    batch: 1 | 2,
    playback: AiFlowDemoCanvasPlayback,
  ): Promise<void>;
  dispose(): void;
}

interface AiFlowDemoDependencies {
  createCanvasSession(taskId: string): AiFlowDemoCanvasSession;
  postMessage(taskId: string, message: AiFlowDemoMessage): void;
  updateAgentActivity(
    taskId: string,
    messageId: string,
    agents: readonly AiFlowDemoAgent[],
  ): void;
}

interface ActiveRun {
  readonly taskId: string;
  readonly color: string;
  readonly controller: AbortController;
  readonly canvas: AiFlowDemoCanvasSession;
  cursor: AiFlowCursorFrame | null;
  activityMessageId: string | null;
  activityVisible: boolean;
}

const EMPTY_STATE: AiFlowDemoState = Object.freeze({ runs: Object.freeze([]) });
const TASK_COLORS = Object.freeze([
  '#ef4444',
  '#2563eb',
  '#16a34a',
  '#9333ea',
  '#ea580c',
  '#0891b2',
]);
const INITIAL_AGENTS: readonly AiFlowDemoAgent[] = Object.freeze([
  Object.freeze({ id: 'layout', label: 'Layout agent', status: 'working' }),
  Object.freeze({ id: 'content', label: 'Content agent', status: 'working' }),
  Object.freeze({ id: 'visual', label: 'Visual agent', status: 'working' }),
]);

class AiFlowDemoAbortError extends Error {
  constructor() {
    super('AI flow demo aborted');
    this.name = 'AiFlowDemoAbortError';
  }
}

function wait(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new AiFlowDemoAbortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      reject(new AiFlowDemoAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function freezeCursor(frame: AiFlowCursorFrame): AiFlowCursorFrame {
  return Object.freeze({
    ...frame,
    point: Object.freeze({ ...frame.point }),
  });
}

export function createAiFlowDemoRun(dependencies: AiFlowDemoDependencies) {
  let state: AiFlowDemoState = EMPTY_STATE;
  let nextMessageId = 1;
  const activeRuns = new Map<string, ActiveRun>();
  const assignedColors = new Map<string, string>();
  const listeners = new Set<() => void>();

  const publishState = () => {
    state = Object.freeze({
      runs: Object.freeze(
        [...activeRuns.values()].map((run) =>
          Object.freeze({
            taskId: run.taskId,
            color: run.color,
            cursor: run.cursor,
          }),
        ),
      ),
    });
    for (const listener of listeners) listener();
  };

  const assignColor = (taskId: string): string => {
    const used = new Set(
      [...activeRuns.values()].map((candidate) => candidate.color),
    );
    const remembered = assignedColors.get(taskId);
    if (remembered && !used.has(remembered)) return remembered;
    const color =
      TASK_COLORS.find((candidate) => !used.has(candidate)) ??
      TASK_COLORS[activeRuns.size % TASK_COLORS.length]!;
    assignedColors.set(taskId, color);
    return color;
  };

  const isCurrent = (run: ActiveRun): boolean =>
    activeRuns.get(run.taskId) === run;

  const postText = (run: ActiveRun, content: string) => {
    if (!isCurrent(run)) return;
    dependencies.postMessage(run.taskId, {
      id: `ai-flow-message-${nextMessageId++}`,
      content,
    });
  };

  const publishCursor = (run: ActiveRun, frame: AiFlowCursorFrame) => {
    if (!isCurrent(run) || run.controller.signal.aborted) return;
    run.cursor = freezeCursor(frame);
    publishState();
  };

  const release = (run: ActiveRun): boolean => {
    if (!isCurrent(run)) return false;
    activeRuns.delete(run.taskId);
    try {
      run.canvas.dispose();
    } finally {
      publishState();
    }
    return true;
  };

  const execute = async (run: ActiveRun): Promise<void> => {
    const { signal } = run.controller;
    try {
      await wait(700, signal);
      postText(run, 'I’m mapping the request into a clear page structure.');
      await wait(1_100, signal);
      postText(
        run,
        'I’ll split the layout, content, and visual polish so they can move in parallel.',
      );
      await wait(1_200, signal);
      const activityMessageId = `ai-flow-message-${nextMessageId++}`;
      run.activityMessageId = activityMessageId;
      dependencies.postMessage(run.taskId, {
        id: activityMessageId,
        content: '',
        activity: {
          kind: 'agent-progress',
          agents: INITIAL_AGENTS,
        },
      });
      run.activityVisible = true;

      await wait(1_800, signal);
      await run.canvas.playBatch(1, {
        signal,
        publishCursor: (frame) => publishCursor(run, frame),
      });
      if (!isCurrent(run) || signal.aborted) return;
      dependencies.updateAgentActivity(
        run.taskId,
        activityMessageId,
        INITIAL_AGENTS.map((agent) =>
          agent.id === 'layout'
            ? { ...agent, status: 'done' as const }
            : agent,
        ),
      );

      await wait(1_200, signal);
      postText(
        run,
        'The first section is on the canvas. I’m tightening the remaining details.',
      );
      await wait(1_400, signal);
      await run.canvas.playBatch(2, {
        signal,
        publishCursor: (frame) => publishCursor(run, frame),
      });
      if (!isCurrent(run) || signal.aborted) return;
      dependencies.updateAgentActivity(
        run.taskId,
        activityMessageId,
        INITIAL_AGENTS.map((agent) => ({
          ...agent,
          status: 'done' as const,
        })),
      );

      await wait(1_200, signal);
      postText(run, 'Done — the test flow added the design to your canvas.');
      release(run);
    } catch (error) {
      if (signal.aborted || error instanceof AiFlowDemoAbortError) return;
      if (!isCurrent(run)) return;
      postText(
        run,
        'The test flow stopped because the canvas could not be updated.',
      );
      release(run);
    }
  };

  const start = (taskId: string): boolean => {
    if (activeRuns.has(taskId)) return false;
    const run: ActiveRun = {
      taskId,
      color: assignColor(taskId),
      controller: new AbortController(),
      canvas: dependencies.createCanvasSession(taskId),
      cursor: null,
      activityMessageId: null,
      activityVisible: false,
    };
    activeRuns.set(taskId, run);
    publishState();
    void execute(run);
    return true;
  };

  const cancel = (taskId: string): void => {
    const run = activeRuns.get(taskId);
    if (!run) return;
    if (run.activityVisible && run.activityMessageId) {
      dependencies.updateAgentActivity(
        taskId,
        run.activityMessageId,
        INITIAL_AGENTS.map((agent) => ({
          ...agent,
          status: 'stopped' as const,
        })),
      );
    }
    run.controller.abort();
    if (!release(run)) return;
    dependencies.postMessage(taskId, {
      id: `ai-flow-message-${nextMessageId++}`,
      content: 'Stopped. Changes already added to the canvas were kept.',
    });
  };

  const dispose = (): void => {
    for (const run of [...activeRuns.values()]) {
      run.controller.abort();
      release(run);
    }
    listeners.clear();
  };

  return Object.freeze({
    getState: (): AiFlowDemoState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    cancel,
    dispose,
  });
}
