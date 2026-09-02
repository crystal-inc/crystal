import { createContext, use, type ReactNode } from 'react';
import type { AiFlowDemoState } from './aiFlowDemoRun';

const EMPTY_AI_FLOW_DEMO_STATE: AiFlowDemoState = Object.freeze({
  runningTaskIds: Object.freeze([]),
  presences: Object.freeze([]),
});

const AiFlowDemoPresenceContext = createContext<AiFlowDemoState>(
  EMPTY_AI_FLOW_DEMO_STATE,
);

export function AiFlowDemoPresenceProvider({
  state,
  children,
}: Readonly<{
  state: AiFlowDemoState;
  children: ReactNode;
}>) {
  return (
    <AiFlowDemoPresenceContext value={state}>
      {children}
    </AiFlowDemoPresenceContext>
  );
}

export function useAiFlowDemoPresence(): AiFlowDemoState {
  return use(AiFlowDemoPresenceContext);
}
