import { useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { AiChatAgentActivity } from '@/features/ai-agent/domain/aiTask';
import {
  createAiFlowDemoRun,
  type AiFlowDemoCanvasSession,
  type AiFlowDemoCanvasSessionDescriptor,
  type AiFlowDemoMessage,
} from './aiFlowDemoRun';

interface UseAiFlowDemoOptions {
  createCanvasSession(
    descriptor: AiFlowDemoCanvasSessionDescriptor,
  ): AiFlowDemoCanvasSession;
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
