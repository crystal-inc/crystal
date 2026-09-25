import { describe, expect, it, vi } from 'vitest';
import { acquireDesignRunApplication } from '@/features/design-agent/composition/designRunApplicationLifecycle';
import type { BrowserAuthSnapshot } from '@/features/auth/authSession';

function fixture() {
  let snapshot: BrowserAuthSnapshot = {
    status: 'authenticated',
    principal: {
      userId: 'user-1',
      sessionId: 'session-1',
      email: 'user@example.test',
      roles: ['user'],
    },
    expiresAt: 1,
    refreshAfter: 1,
    providers: [],
  };
  const listeners = new Set<() => void>();
  const session = {
    getSnapshot: () => snapshot,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const runtime = { disposeApplication: vi.fn(async () => {}) };
  return {
    session,
    runtime,
    change(next: BrowserAuthSnapshot) {
      snapshot = next;
      for (const fn of listeners) fn();
    },
  };
}

describe('design run authenticated application lifetime', () => {
  it('disposes all run state immediately when authentication is lost', async () => {
    const f = fixture();
    const release = acquireDesignRunApplication(f.runtime, f.session);
    f.change({ status: 'unauthenticated' });
    expect(f.runtime.disposeApplication).toHaveBeenCalledOnce();
    release();
    await Promise.resolve();
  });
  it('survives immediate React remount but disposes on actual application removal', async () => {
    const f = fixture();
    const release = acquireDesignRunApplication(f.runtime, f.session);
    release();
    const releaseAgain = acquireDesignRunApplication(f.runtime, f.session);
    await Promise.resolve();
    expect(f.runtime.disposeApplication).not.toHaveBeenCalled();
    releaseAgain();
    await Promise.resolve();
    expect(f.runtime.disposeApplication).toHaveBeenCalledOnce();
  });
});
