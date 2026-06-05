import { describe, it, expect, beforeEach } from 'vitest';
import { useAiAgentStore } from '@/features/editor/core/stores/aiAgent';

describe('useAiAgentStore — live status narration', () => {
  beforeEach(() => {
    useAiAgentStore.setState({ currentStatus: null, status: 'idle', events: [] });
  });

  it('starts with no current status', () => {
    expect(useAiAgentStore.getState().currentStatus).toBeNull();
  });

  it('clear() resets currentStatus to null', () => {
    useAiAgentStore.setState({ currentStatus: 'Building Header…' });
    useAiAgentStore.getState().clear();
    expect(useAiAgentStore.getState().currentStatus).toBeNull();
  });

  it('stop() resets currentStatus to null', () => {
    useAiAgentStore.setState({ currentStatus: 'Adjusting layout…' });
    useAiAgentStore.getState().stop();
    expect(useAiAgentStore.getState().currentStatus).toBeNull();
  });

  it('reduceApplyingStatus picks up the label from an applying event', () => {
    const { reduceCurrentStatus } = useAiAgentStore.getState();
    expect(
      reduceCurrentStatus('Reading…', {
        type: 'applying',
        index: 0,
        opCount: 1,
        label: 'Building Header…',
      }),
    ).toBe('Building Header…');
  });

  it('reduceCurrentStatus keeps the previous status when an event has no label', () => {
    const { reduceCurrentStatus } = useAiAgentStore.getState();
    expect(reduceCurrentStatus('Building Header…', { type: 'text', text: 'hi' })).toBe(
      'Building Header…',
    );
    expect(
      reduceCurrentStatus('Building Header…', { type: 'applying', index: 1, opCount: 1 }),
    ).toBe('Building Header…');
  });
});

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
