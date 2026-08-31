import type {
  AiChatActivity,
  AiChatAgentActivity,
  AiChatTimingActivity,
} from '@/features/ai-agent/domain/aiTask';
import { generateId } from '@repo/shared';

export type AiFlowDemoAgent = AiChatAgentActivity['agents'][number];

export interface AiFlowDemoMessage {
  readonly id: string;
  readonly content: string;
  readonly activity?: AiChatActivity;
}

export interface AiFlowCursorPoint {
  readonly x: number;
  readonly y: number;
}

export type AiFlowCursorPhase = 'moving' | 'pressed' | 'dragging' | 'released';

export interface AiFlowCursorFrame {
  readonly point: AiFlowCursorPoint;
  readonly phase: AiFlowCursorPhase;
  readonly tilt?: number;
  readonly visible: boolean;
}

export type AiFlowSubagentStatus = 'working' | 'stopped';

export interface AiFlowSubagentDescriptor {
  readonly id: 'layout' | 'content' | 'visual';
  readonly label: string;
  readonly color: string;
}

export interface AiFlowSubagentPresence {
  readonly taskId: string;
  readonly subagentId: AiFlowSubagentDescriptor['id'];
  readonly label: string;
  readonly color: string;
  readonly status: AiFlowSubagentStatus;
  readonly cursor: AiFlowCursorFrame | null;
}

export interface AiFlowDemoState {
  readonly presences: readonly AiFlowSubagentPresence[];
  readonly runningTaskIds: readonly string[];
}

export interface AiFlowDemoCanvasPlayback {
  readonly signal: AbortSignal;
  publishCursor(frame: AiFlowCursorFrame): void;
}

export interface AiFlowDemoCanvasSessionDescriptor {
  readonly taskId: string;
  readonly subagent: AiFlowSubagentDescriptor;
  readonly compositionId: string;
}

export interface AiFlowDemoCanvasSession {
  play(playback: AiFlowDemoCanvasPlayback): Promise<void>;
  dispose(): void;
}

interface AiFlowDemoDependencies {
  createCanvasSession(
    descriptor: AiFlowDemoCanvasSessionDescriptor,
  ): AiFlowDemoCanvasSession;
  postMessage(taskId: string, message: AiFlowDemoMessage): void;
  updateAgentActivity(
    taskId: string,
    messageId: string,
    agents: readonly AiFlowDemoAgent[],
  ): void;
  updateTimingActivity(
    taskId: string,
    messageId: string,
    activity: AiChatTimingActivity,
  ): void;
}

type SubagentOutcome = AiFlowSubagentStatus | 'done';

interface ActiveSubagent {
  readonly descriptor: AiFlowSubagentDescriptor;
  readonly canvas: AiFlowDemoCanvasSession;
  cursor: AiFlowCursorFrame | null;
  outcome: SubagentOutcome;
}

interface ActiveTaskRun {
  readonly taskId: string;
  readonly controller: AbortController;
  readonly subagents: ReadonlyMap<
    AiFlowSubagentDescriptor['id'],
    ActiveSubagent
  >;
  activityMessageId: string | null;
  readonly timing: ActiveRunTiming;
}

interface ActiveRunTiming {
  readonly startedAt: number;
  readonly messageId: string;
  timer: ReturnType<typeof setInterval> | null;
  lastElapsedSeconds: number;
  status: AiChatTimingActivity['status'];
}

const EMPTY_STATE: AiFlowDemoState = Object.freeze({
  runningTaskIds: Object.freeze([]),
  presences: Object.freeze([]),
});

const SUBAGENTS: readonly AiFlowSubagentDescriptor[] = Object.freeze([
  Object.freeze({ id: 'layout', label: 'Layout agent', color: '#2F6BFF' }),
  Object.freeze({ id: 'content', label: 'Content agent', color: '#8B5CF6' }),
  Object.freeze({ id: 'visual', label: 'Visual agent', color: '#F97316' }),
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

function agentsFor(run: ActiveTaskRun): readonly AiFlowDemoAgent[] {
  return Object.freeze(
    SUBAGENTS.map((descriptor) => {
      const subagent = run.subagents.get(descriptor.id)!;
      return Object.freeze({
        id: descriptor.id,
        label: descriptor.label,
        status: subagent.outcome,
      });
    }),
  );
}

function presenceFor(
  taskId: string,
  subagent: ActiveSubagent,
): AiFlowSubagentPresence {
  return Object.freeze({
    taskId,
    subagentId: subagent.descriptor.id,
    label: subagent.descriptor.label,
    color: subagent.descriptor.color,
    status: subagent.outcome === 'stopped' ? 'stopped' : 'working',
    cursor: subagent.cursor,
  });
}

export function createAiFlowDemoRun(dependencies: AiFlowDemoDependencies) {
  let state: AiFlowDemoState = EMPTY_STATE;
  let nextMessageId = 1;
  const activeTaskRuns = new Map<string, ActiveTaskRun>();
  const startingTaskIds = new Set<string>();
  const stoppedPresences = new Map<string, readonly AiFlowSubagentPresence[]>();
  const listeners = new Set<() => void>();

  const isCurrent = (run: ActiveTaskRun): boolean =>
    activeTaskRuns.get(run.taskId) === run;

  const elapsedSecondsFor = (timing: ActiveRunTiming): number =>
    Math.max(0, Math.floor((Date.now() - timing.startedAt) / 1_000));

  const timingActivity = (timing: ActiveRunTiming): AiChatTimingActivity =>
    Object.freeze({
      kind: 'run-timing',
      status: timing.status,
      elapsedSeconds: timing.lastElapsedSeconds,
    });

  const publishTiming = (taskId: string, timing: ActiveRunTiming): void => {
    dependencies.updateTimingActivity(
      taskId,
      timing.messageId,
      timingActivity(timing),
    );
  };

  const stopTimingSilently = (timing: ActiveRunTiming): void => {
    if (timing.timer !== null) clearInterval(timing.timer);
    timing.timer = null;
  };

  const finalizeTiming = (
    taskId: string,
    timing: ActiveRunTiming,
    status: 'completed' | 'stopped',
  ): void => {
    if (timing.status !== 'working') return;
    stopTimingSilently(timing);
    timing.status = status;
    timing.lastElapsedSeconds = elapsedSecondsFor(timing);
    publishTiming(taskId, timing);
  };

  const startTiming = (
    taskId: string,
    startedAt: number,
    messageId: string,
  ): ActiveRunTiming => {
    const timing: ActiveRunTiming = {
      startedAt,
      messageId,
      timer: null,
      lastElapsedSeconds: 0,
      status: 'working',
    };
    dependencies.postMessage(taskId, {
      id: messageId,
      content: '',
      activity: timingActivity(timing),
    });
    timing.timer = setInterval(() => {
      if (timing.status !== 'working') return;
      const elapsedSeconds = elapsedSecondsFor(timing);
      if (elapsedSeconds === timing.lastElapsedSeconds) return;
      timing.lastElapsedSeconds = elapsedSeconds;
      publishTiming(taskId, timing);
    }, 1_000);
    return timing;
  };

  const publishState = () => {
    const retainedStoppedPresences = [...stoppedPresences.values()].flat();
    const activeNonDoneSubagentPresences = [...activeTaskRuns.values()].flatMap(
      (run) =>
        SUBAGENTS.flatMap((descriptor) => {
          const subagent = run.subagents.get(descriptor.id)!;
          return subagent.outcome === 'done'
            ? []
            : [presenceFor(run.taskId, subagent)];
        }),
    );
    state = Object.freeze({
      runningTaskIds: Object.freeze([...activeTaskRuns.keys()]),
      presences: Object.freeze([
        ...retainedStoppedPresences,
        ...activeNonDoneSubagentPresences,
      ]),
    });
    for (const listener of listeners) listener();
  };

  const postText = (run: ActiveTaskRun, content: string) => {
    if (!isCurrent(run)) return;
    dependencies.postMessage(run.taskId, {
      id: `ai-flow-message-${nextMessageId++}`,
      content,
    });
  };

  const updateActivity = (run: ActiveTaskRun) => {
    if (!isCurrent(run) || !run.activityMessageId) return;
    dependencies.updateAgentActivity(
      run.taskId,
      run.activityMessageId,
      agentsFor(run),
    );
  };

  const publishCursor = (
    run: ActiveTaskRun,
    subagent: ActiveSubagent,
    frame: AiFlowCursorFrame,
  ) => {
    if (
      !isCurrent(run) ||
      run.controller.signal.aborted ||
      subagent.outcome !== 'working'
    )
      return;
    subagent.cursor = freezeCursor(frame);
    publishState();
  };

  const release = (run: ActiveTaskRun, retainStopped: boolean): boolean => {
    if (!isCurrent(run)) return false;
    stopTimingSilently(run.timing);
    activeTaskRuns.delete(run.taskId);
    if (retainStopped) {
      const retained = SUBAGENTS.flatMap((descriptor) => {
        const subagent = run.subagents.get(descriptor.id)!;
        return subagent.outcome === 'stopped'
          ? [presenceFor(run.taskId, subagent)]
          : [];
      });
      if (retained.length > 0) stoppedPresences.set(run.taskId, retained);
    }
    for (const subagent of run.subagents.values()) subagent.canvas.dispose();
    publishState();
    return true;
  };

  const playSubagent = async (
    run: ActiveTaskRun,
    subagent: ActiveSubagent,
  ): Promise<void> => {
    try {
      await subagent.canvas.play({
        signal: run.controller.signal,
        publishCursor: (frame) => publishCursor(run, subagent, frame),
      });
      if (!isCurrent(run) || run.controller.signal.aborted) return;
      subagent.outcome = 'done';
      subagent.cursor = null;
      updateActivity(run);
      publishState();
    } catch (error) {
      if (
        run.controller.signal.aborted ||
        error instanceof AiFlowDemoAbortError ||
        !isCurrent(run)
      )
        return;
      subagent.outcome = 'stopped';
      subagent.cursor = null;
      updateActivity(run);
      publishState();
    }
  };

  const execute = async (run: ActiveTaskRun): Promise<void> => {
    const { signal } = run.controller;
    try {
      await wait(700, signal);
      postText(run, 'I’m setting up a realistic product workspace.');
      await wait(1_100, signal);
      postText(
        run,
        'Layout, content, and visual passes will move in parallel.',
      );
      await wait(1_200, signal);
      const activityMessageId = `ai-flow-message-${nextMessageId++}`;
      run.activityMessageId = activityMessageId;
      dependencies.postMessage(run.taskId, {
        id: activityMessageId,
        content: '',
        activity: { kind: 'agent-progress', agents: agentsFor(run) },
      });

      await wait(1_800, signal);
      await Promise.all(
        SUBAGENTS.map((descriptor) =>
          playSubagent(run, run.subagents.get(descriptor.id)!),
        ),
      );
      if (!isCurrent(run) || signal.aborted) return;
      const hasStopped = SUBAGENTS.some(
        (descriptor) => run.subagents.get(descriptor.id)!.outcome === 'stopped',
      );
      finalizeTiming(
        run.taskId,
        run.timing,
        hasStopped ? 'stopped' : 'completed',
      );
      postText(
        run,
        hasStopped
          ? 'The test flow finished with some changes that could not be added to the canvas.'
          : 'Done — the Orbit workspace is ready on the canvas.',
      );
      release(run, true);
    } catch (error) {
      if (signal.aborted || error instanceof AiFlowDemoAbortError) return;
      if (!isCurrent(run)) return;
      finalizeTiming(run.taskId, run.timing, 'stopped');
      postText(
        run,
        'The test flow stopped because the canvas could not be updated.',
      );
      release(run, true);
    }
  };

  const start = (taskId: string, onAccepted?: () => void): boolean => {
    if (activeTaskRuns.has(taskId) || startingTaskIds.has(taskId)) return false;
    startingTaskIds.add(taskId);
    try {
      const startedAt = Date.now();
      const timingMessageId = `ai-flow-message-${nextMessageId++}`;
      onAccepted?.();
      const timing = startTiming(taskId, startedAt, timingMessageId);
      const compositionId = generateId();
      const controller = new AbortController();
      const subagents = new Map<
        AiFlowSubagentDescriptor['id'],
        ActiveSubagent
      >();
      try {
        for (const descriptor of SUBAGENTS) {
          const canvas = dependencies.createCanvasSession({
            taskId,
            subagent: descriptor,
            compositionId,
          });
          subagents.set(descriptor.id, {
            descriptor,
            canvas,
            cursor: null,
            outcome: 'working',
          });
        }
      } catch {
        finalizeTiming(taskId, timing, 'stopped');
        for (const subagent of subagents.values()) subagent.canvas.dispose();
        dependencies.postMessage(taskId, {
          id: `ai-flow-message-${nextMessageId++}`,
          content:
            'The test flow stopped because the canvas could not be updated.',
        });
        return true;
      }

      stoppedPresences.delete(taskId);
      const run: ActiveTaskRun = {
        taskId,
        controller,
        subagents,
        activityMessageId: null,
        timing,
      };
      activeTaskRuns.set(taskId, run);
      publishState();
      void execute(run);
      return true;
    } finally {
      startingTaskIds.delete(taskId);
    }
  };

  const cancel = (taskId: string): void => {
    const run = activeTaskRuns.get(taskId);
    if (!run) return;
    finalizeTiming(run.taskId, run.timing, 'stopped');
    for (const subagent of run.subagents.values()) {
      if (subagent.outcome === 'working') {
        subagent.outcome = 'stopped';
        subagent.cursor = null;
      }
    }
    updateActivity(run);
    run.controller.abort();
    if (!release(run, true)) return;
    dependencies.postMessage(taskId, {
      id: `ai-flow-message-${nextMessageId++}`,
      content: 'Stopped. Changes already added to the canvas were kept.',
    });
  };

  const dispose = (): void => {
    for (const run of [...activeTaskRuns.values()]) {
      stopTimingSilently(run.timing);
      run.controller.abort();
      release(run, false);
    }
    stoppedPresences.clear();
    publishState();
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
