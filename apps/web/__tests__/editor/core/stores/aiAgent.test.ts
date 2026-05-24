import { describe, it, expect, beforeEach } from 'vitest';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';

describe('useAiAgentStore — AI mode flag', () => {
  beforeEach(() => {
    useAiAgentStore.setState({ aiMode: false });
  });

  it('starts with AI mode off', () => {
    expect(useAiAgentStore.getState().aiMode).toBe(false);
  });

  it('setAiMode flips the flag', () => {
    useAiAgentStore.getState().setAiMode(true);
    expect(useAiAgentStore.getState().aiMode).toBe(true);
    useAiAgentStore.getState().setAiMode(false);
    expect(useAiAgentStore.getState().aiMode).toBe(false);
  });

  it('toggleAiMode toggles the flag', () => {
    useAiAgentStore.getState().toggleAiMode();
    expect(useAiAgentStore.getState().aiMode).toBe(true);
    useAiAgentStore.getState().toggleAiMode();
    expect(useAiAgentStore.getState().aiMode).toBe(false);
  });
});
