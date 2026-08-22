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
  it('subscribeKeyed("plugin/preview/*", cb) fires when setLocalKey writes a matching key', async () => {
    const { presenceProvider: p } = await freshProvider();
    const cb = vi.fn();
    const off = p.subscribeKeyed('plugin/preview/*', cb);
    p.setLocalKey('plugin/preview/run-1', { ops: [] });
    expect(cb).toHaveBeenCalled();
    off();
  });

  it('does not fire for non-matching keys', async () => {
    const { presenceProvider: p } = await freshProvider();
    const cb = vi.fn();
    const off = p.subscribeKeyed('plugin/preview/*', cb);
    p.setLocalKey('other/key', { x: 1 });
    expect(cb).not.toHaveBeenCalled();
    off();
  });

  it('setLocalKey(key, null) fires the listener with null value (treated as deletion)', async () => {
    const { presenceProvider: p } = await freshProvider();
    const cb = vi.fn();
    const off = p.subscribeKeyed('plugin/preview/*', cb);
    p.setLocalKey('plugin/preview/run-1', { ops: [] });
    p.setLocalKey('plugin/preview/run-1', null);
    expect(cb).toHaveBeenCalledTimes(2);
    const lastCall = cb.mock.calls[cb.mock.calls.length - 1];
    expect(lastCall![2]).toBeNull();
    off();
  });

  it('unsubscribe stops future notifications', async () => {
    const { presenceProvider: p } = await freshProvider();
    const cb = vi.fn();
    const off = p.subscribeKeyed('plugin/preview/*', cb);
    off();
    p.setLocalKey('plugin/preview/run-1', { ops: [] });
    expect(cb).not.toHaveBeenCalled();
  });

  it('setSharedKey also fires matching subscribeKeyed listeners', async () => {
    const { presenceProvider: p } = await freshProvider();
    const cb = vi.fn();
    const off = p.subscribeKeyed('plugin/preview/*', cb);
    p.setSharedKey('plugin/preview/run-2', { ops: [1, 2] });
    expect(cb).toHaveBeenCalledTimes(1);
    off();
  });

  it('exact pattern match works alongside prefix patterns', async () => {
    const { presenceProvider: p } = await freshProvider();
    const cbExact = vi.fn();
    const cbPrefix = vi.fn();
    const off1 = p.subscribeKeyed('ai/status', cbExact);
    const off2 = p.subscribeKeyed('ai/*', cbPrefix);
    p.setLocalKey('ai/status', 'idle');
    expect(cbExact).toHaveBeenCalledTimes(1);
    expect(cbPrefix).toHaveBeenCalledTimes(1);
    p.setLocalKey('ai/other', 'running');
    expect(cbExact).toHaveBeenCalledTimes(1); // still 1 — no new call
    expect(cbPrefix).toHaveBeenCalledTimes(2);
    off1();
    off2();
  });

  it('clearLocalPresence clears gesture and keyed state and notifies subscribers', async () => {
    const { presenceProvider: p, clearLocalPresence } = await freshProvider();
    const gestureListener = vi.fn();
    const keyedListener = vi.fn();
    p.subscribe(gestureListener);
    p.subscribeKeyed('*', keyedListener);
    p.setLocalPresence({
      gestureId: 'gesture-1',
      kind: 'drag',
      nodeIds: ['node-1'],
      overrides: new Map(),
    });
    p.setLocalKey('plugin/preview/run-1', { ops: [] });

    clearLocalPresence();

    expect(p.getLocalPresence()).toBeNull();
    expect(p.getKeyedPresences().get('local')).toBeUndefined();
    expect(gestureListener).toHaveBeenCalledTimes(2);
    expect(keyedListener).toHaveBeenLastCalledWith(
      'local',
      'plugin/preview/run-1',
      null,
    );
  });
});
