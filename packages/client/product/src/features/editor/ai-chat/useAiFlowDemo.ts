import { useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { AiChatAgentActivity } from '@/features/ai-agent/domain/aiTask';
import { createAiFlowDemoRun, type AiFlowDemoMessage } from './aiFlowDemoRun';

interface AiFlowDemoCanvasSession {
  addBatch(batch: 1 | 2): Promise<void>;
}

interface UseAiFlowDemoOptions {
  createCanvasSession(): AiFlowDemoCanvasSession;
  postMessage(taskId: string, message: AiFlowDemoMessage): void;
  updateAgentActivity(
    taskId: string,
    messageId: string,
    agents: AiChatAgentActivity['agents'],
  ): void;
}

export function useAiFlowDemo(options: UseAiFlowDemoOptions) {
  const [run] = useState(() =>
    createAiFlowDemoRun({
      createCanvasSession: options.createCanvasSession,
      postMessage: options.postMessage,
      updateAgentActivity: options.updateAgentActivity,
    }),
  );
  const state = useSyncExternalStore(run.subscribe, run.getState, run.getState);

  useMountEffect(() => () => run.dispose());

  return Object.freeze({ state, start: run.start, cancel: run.cancel });
}
