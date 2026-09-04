import { useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type {
  AiChatAgentActivity,
  AiChatTimingActivity,
} from '@/features/ai-agent/domain/aiTask';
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
  updateTimingActivity(
    taskId: string,
    messageId: string,
    activity: AiChatTimingActivity,
  ): void;
}

export function useAiFlowDemo(options: UseAiFlowDemoOptions) {
  const [run] = useState(() =>
    createAiFlowDemoRun({
      createCanvasSession: options.createCanvasSession,
      postMessage: options.postMessage,
      updateAgentActivity: options.updateAgentActivity,
      updateTimingActivity: options.updateTimingActivity,
    }),
  );
  const state = useSyncExternalStore(run.subscribe, run.getState, run.getState);

  useMountEffect(() => () => run.dispose());

  return Object.freeze({
    state,
    start: run.start,
    cancel: run.cancel,
    reset: () => {
      for (const taskId of run.getState().runningTaskIds) run.cancel(taskId);
    },
  });
}
