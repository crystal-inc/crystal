import type { AiChatAgentActivity } from '@/features/ai-agent/domain/aiTask';

export type AiFlowDemoAgent = AiChatAgentActivity['agents'][number];

export interface AiFlowDemoMessage {
  readonly id: string;
  readonly content: string;
  readonly activity?: AiChatAgentActivity;
}

interface AiFlowDemoCanvasSession {
  addBatch(batch: 1 | 2): Promise<void>;
}

interface AiFlowDemoDependencies {
  createCanvasSession(): AiFlowDemoCanvasSession;
  postMessage(taskId: string, message: AiFlowDemoMessage): void;
  updateAgentActivity(
    taskId: string,
    messageId: string,
    agents: readonly AiFlowDemoAgent[],
  ): void;
}

export type AiFlowDemoState =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'running'; taskId: string }>;

const IDLE: AiFlowDemoState = Object.freeze({ kind: 'idle' });
const INITIAL_AGENTS: readonly AiFlowDemoAgent[] = Object.freeze([
  Object.freeze({ id: 'layout', label: 'Layout agent', status: 'working' }),
  Object.freeze({ id: 'content', label: 'Content agent', status: 'working' }),
  Object.freeze({ id: 'visual', label: 'Visual agent', status: 'working' }),
]);

export function createAiFlowDemoRun(dependencies: AiFlowDemoDependencies) {
  let state: AiFlowDemoState = IDLE;
  let generation = 0;
  let nextMessageId = 1;
  let activeActivityMessageId: string | null = null;
  let activityVisible = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();

  const setState = (next: AiFlowDemoState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  const postText = (taskId: string, content: string) => {
    dependencies.postMessage(taskId, {
      id: `ai-flow-message-${nextMessageId++}`,
      content,
    });
  };

  const schedule = (
    delayMs: number,
    token: number,
    task: () => void | Promise<void>,
  ) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (generation !== token) return;
      void Promise.resolve(task()).catch(() => {
        if (generation !== token) return;
        generation += 1;
        for (const pending of timers) clearTimeout(pending);
        timers.clear();
        postText(
          state.kind === 'running' ? state.taskId : '',
          'The test flow stopped because the canvas could not be updated.',
        );
        setState(IDLE);
      });
    }, delayMs);
    timers.add(timer);
  };

  const start = (taskId: string): boolean => {
    if (state.kind === 'running') return false;
    const token = ++generation;
    const canvas = dependencies.createCanvasSession();
    const activityMessageId = `ai-flow-message-${nextMessageId++}`;
    activeActivityMessageId = activityMessageId;
    activityVisible = false;
    setState(Object.freeze({ kind: 'running', taskId }));

    schedule(700, token, () => {
      postText(taskId, 'I’m mapping the request into a clear page structure.');
    });
    schedule(1_800, token, () => {
      postText(
        taskId,
        'I’ll split the layout, content, and visual polish so they can move in parallel.',
      );
    });
    schedule(3_000, token, () => {
      dependencies.postMessage(taskId, {
        id: activityMessageId,
        content: '',
        activity: {
          kind: 'agent-progress',
          agents: INITIAL_AGENTS,
        },
      });
      activityVisible = true;
    });
    schedule(4_800, token, async () => {
      await canvas.addBatch(1);
      if (generation !== token) return;
      dependencies.updateAgentActivity(
        taskId,
        activityMessageId,
        INITIAL_AGENTS.map((agent) =>
          agent.id === 'layout' ? { ...agent, status: 'done' as const } : agent,
        ),
      );
    });
    schedule(6_000, token, () => {
      postText(
        taskId,
        'The first section is on the canvas. I’m tightening the remaining details.',
      );
    });
    schedule(7_400, token, async () => {
      await canvas.addBatch(2);
      if (generation !== token) return;
      dependencies.updateAgentActivity(
        taskId,
        activityMessageId,
        INITIAL_AGENTS.map((agent) => ({ ...agent, status: 'done' as const })),
      );
    });
    schedule(8_600, token, () => {
      postText(taskId, 'Done — the test flow added the design to your canvas.');
      setState(IDLE);
    });
    return true;
  };

  const cancel = (): void => {
    if (state.kind !== 'running') return;
    const taskId = state.taskId;
    if (activityVisible && activeActivityMessageId) {
      dependencies.updateAgentActivity(
        taskId,
        activeActivityMessageId,
        INITIAL_AGENTS.map((agent) => ({
          ...agent,
          status: 'stopped' as const,
        })),
      );
    }
    generation += 1;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    setState(IDLE);
    postText(taskId, 'Stopped. Changes already added to the canvas were kept.');
  };

  const dispose = (): void => {
    generation += 1;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    if (state.kind === 'running') setState(IDLE);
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
