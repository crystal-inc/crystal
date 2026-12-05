import { describe, it, expect, vi } from 'vitest';

// We import the module fresh per test so singleton state does not leak.
// Vitest module isolation via vi.resetModules() + dynamic import gives us
// a clean LocalPresenceProvider for each test.

async function freshProvider() {
  vi.resetModules();
  const mod = await import('@/features/editor/core/engine/presenceProvider');
  return mod;
}

describe('presenceProvider — keyed subscription for local-only plugin preview', () => {
  it('filters local and shared preview notifications and reports exact deletion', async () => {
    const { presenceProvider: p } = await freshProvider();
    const cb = vi.fn();
    const off = p.subscribeKeyed('plugin/preview/*', cb);
    try {
      expect(p.getKeyedPresences().get('local')).toBeUndefined();
      p.setSharedKey('plugin/preview/run-2', { ops: [1, 2] });
      expect(cb).toHaveBeenCalledExactlyOnceWith(
        'local',
        'plugin/preview/run-2',
        { ops: [1, 2] },
      );
      expect(p.getKeyedPresences().get('local')).toEqual({
        'plugin/preview/run-2': { ops: [1, 2] },
      });

      p.setLocalKey('other/key', { x: 1 });
      expect(cb).toHaveBeenCalledTimes(1);
      expect(p.getKeyedPresences().get('local')).toEqual({
        'other/key': { x: 1 },
        'plugin/preview/run-2': { ops: [1, 2] },
      });

      p.setLocalKey('plugin/preview/run-1', { ops: [] });
      expect(cb).toHaveBeenCalledTimes(2);
      expect(cb).toHaveBeenLastCalledWith('local', 'plugin/preview/run-1', {
        ops: [],
      });
      expect(p.getKeyedPresences().get('local')).toEqual({
        'other/key': { x: 1 },
        'plugin/preview/run-1': { ops: [] },
        'plugin/preview/run-2': { ops: [1, 2] },
      });

      p.setLocalKey('plugin/preview/run-1', null);
      expect(cb).toHaveBeenCalledTimes(3);
      expect(cb).toHaveBeenLastCalledWith(
        'local',
        'plugin/preview/run-1',
        null,
      );
      expect(p.getKeyedPresences().get('local')).toEqual({
        'other/key': { x: 1 },
        'plugin/preview/run-2': { ops: [1, 2] },
      });
    } finally {
      off();
    }
  });

  it('keeps exact and prefix listeners independent and stops a cold subscription', async () => {
    const { presenceProvider: p } = await freshProvider();
    const retired = vi.fn();
    p.subscribeKeyed('plugin/preview/*', retired)();
    const active = vi.fn();
    const exact = vi.fn();
    const prefix = vi.fn();
    const offActive = p.subscribeKeyed('plugin/preview/*', active);
    const offExact = p.subscribeKeyed('ai/status', exact);
    const offPrefix = p.subscribeKeyed('ai/*', prefix);
    try {
      p.setLocalKey('plugin/preview/run-1', { ops: [] });
      expect(retired).not.toHaveBeenCalled();
      expect(active).toHaveBeenCalledExactlyOnceWith(
        'local',
        'plugin/preview/run-1',
        { ops: [] },
      );
      expect(exact).not.toHaveBeenCalled();
      expect(prefix).not.toHaveBeenCalled();

      p.setLocalKey('ai/status', 'idle');
      expect(exact).toHaveBeenCalledExactlyOnceWith(
        'local',
        'ai/status',
        'idle',
      );
      expect(prefix).toHaveBeenCalledExactlyOnceWith(
        'local',
        'ai/status',
        'idle',
      );
      p.setLocalKey('ai/other', 'running');
      expect(exact).toHaveBeenCalledTimes(1);
      expect(prefix).toHaveBeenCalledTimes(2);
      expect(prefix).toHaveBeenLastCalledWith('local', 'ai/other', 'running');
      expect(active).toHaveBeenCalledTimes(1);
      expect(retired).not.toHaveBeenCalled();
    } finally {
      offActive();
      offExact();
      offPrefix();
    }
  });

  it('clearLocalPresence clears gesture and keyed state and notifies subscribers', async () => {
    const { presenceProvider: p, clearLocalPresence } = await freshProvider();
    const gestureListener = vi.fn();
    const keyedListener = vi.fn();
    const offGesture = p.subscribe(gestureListener);
    const offKeyed = p.subscribeKeyed('*', keyedListener);
    const gesture = {
      gestureId: 'gesture-1',
      kind: 'drag' as const,
      nodeIds: ['node-1'],
      overrides: new Map(),
    };
    try {
      expect(p.getLocalPresence()).toBeNull();
      expect(p.getKeyedPresences().get('local')).toBeUndefined();
      p.setLocalPresence(gesture);
      p.setLocalKey('plugin/preview/run-1', { ops: [] });
      expect(p.getLocalPresence()).toEqual(gesture);
      expect(gestureListener).toHaveBeenCalledTimes(1);
      expect(keyedListener).toHaveBeenCalledExactlyOnceWith(
        'local',
        'plugin/preview/run-1',
        { ops: [] },
      );

      clearLocalPresence();

      expect(p.getLocalPresence()).toBeNull();
      expect(p.getKeyedPresences().get('local')).toBeUndefined();
      expect(gestureListener).toHaveBeenCalledTimes(2);
      expect(keyedListener).toHaveBeenCalledTimes(2);
      expect(keyedListener).toHaveBeenLastCalledWith(
        'local',
        'plugin/preview/run-1',
        null,
      );
    } finally {
      offGesture();
      offKeyed();
    }
  });
});
