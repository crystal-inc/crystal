import { describe, it, expect, afterEach } from 'vitest';
import { useAiModeStore } from '@/features/editor/core/stores/aiMode';

afterEach(() => {
  useAiModeStore.setState({ aiActive: false });
});

describe('aiMode store', () => {
  it('defaults to AI off', () => {
    expect(useAiModeStore.getState().aiActive).toBe(false);
  });

  it('setAiActive sets the flag', () => {
    useAiModeStore.getState().setAiActive(true);
    expect(useAiModeStore.getState().aiActive).toBe(true);
  });

  it('toggleAiActive flips the flag', () => {
    useAiModeStore.getState().toggleAiActive();
    expect(useAiModeStore.getState().aiActive).toBe(true);
    useAiModeStore.getState().toggleAiActive();
    expect(useAiModeStore.getState().aiActive).toBe(false);
  });
});
