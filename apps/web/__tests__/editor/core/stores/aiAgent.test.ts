import { describe, it, expect, beforeEach } from 'vitest';
import { useAiAgentStore, placeBesideRoots } from '@/features/editor/core/stores/aiAgent';

describe('placeBesideRoots — placeholder frame position', () => {
  it('places at the world origin when there are no roots', () => {
    expect(placeBesideRoots([])).toEqual({ x: 0, y: 0 });
  });

  it('places beside the right-most root (max right edge + 100 gap), aligned to the top-most root', () => {
    const roots = [
      { x: 0, y: 50, width: 200, height: 400 }, // right edge 200
      { x: 300, y: 20, width: 150, height: 300 }, // right edge 450, top 20
    ];
    expect(placeBesideRoots(roots)).toEqual({ x: 450 + 100, y: 20 });
  });

  it('handles a single root', () => {
    expect(placeBesideRoots([{ x: 10, y: 10, width: 100, height: 100 }])).toEqual({
      x: 110 + 100,
      y: 10,
    });
  });

  it('handles negative coordinates', () => {
    const roots = [{ x: -500, y: -200, width: 100, height: 100 }];
    expect(placeBesideRoots(roots)).toEqual({ x: -400 + 100, y: -200 });
  });
});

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
