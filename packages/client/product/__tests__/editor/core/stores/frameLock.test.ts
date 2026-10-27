import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock';

describe('frameLock store', () => {
  beforeEach(() => {
    useFrameLockStore.setState({ locks: new Map() });
  });

  it('starts with no locks', () => {
    expect(useFrameLockStore.getState().locks.size).toBe(0);
  });

  describe('setLock / clearLock', () => {
    it('sets an escape lock', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape');
      const lock = useFrameLockStore.getState().locks.get('node1');
      expect(lock).toEqual({ frameId: 'frame1', kind: 'escape' });
    });

    it('sets an enter lock', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter');
      const lock = useFrameLockStore.getState().locks.get('node1');
      expect(lock).toEqual({ frameId: 'frame1', kind: 'enter' });
    });

    it('overwrites previous lock for same node', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape');
      useFrameLockStore.getState().setLock('node1', 'frame2', 'enter');
      const lock = useFrameLockStore.getState().locks.get('node1');
      expect(lock).toEqual({ frameId: 'frame2', kind: 'enter' });
    });

    it('clears a lock', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape');
      useFrameLockStore.getState().clearLock('node1');
      expect(useFrameLockStore.getState().locks.has('node1')).toBe(false);
    });

    it('clearing non-existent lock is safe', () => {
      useFrameLockStore.getState().clearLock('nonexistent');
      expect(useFrameLockStore.getState().locks.size).toBe(0);
    });

    it('does not notify subscribers when clearing an absent lock', () => {
      const before = useFrameLockStore.getState();
      const subscriber = vi.fn();
      const unsubscribe = useFrameLockStore.subscribe(subscriber);
      try {
        before.clearLock('absent');
        expect(useFrameLockStore.getState()).toBe(before);
        expect(subscriber).not.toHaveBeenCalled();
      } finally {
        unsubscribe();
      }
    });

    it('clears multiple locks in one notification while preserving other locks', () => {
      const store = useFrameLockStore;
      store.getState().setLock('a', 'frame', 'escape');
      store.getState().setLock('b', 'frame', 'enter');
      store.getState().setLock('keep', 'other', 'escape');
      const subscriber = vi.fn();
      const unsubscribe = store.subscribe(subscriber);
      try {
        store.getState().clearLocks(['a', 'a', 'absent', 'b']);
        expect([...store.getState().locks.keys()]).toEqual(['keep']);
        expect(subscriber).toHaveBeenCalledTimes(1);
        const after = store.getState();
        after.clearLocks(['a', 'absent']);
        after.clearLocks([]);
        expect(store.getState()).toBe(after);
        expect(subscriber).toHaveBeenCalledTimes(1);
      } finally {
        unsubscribe();
      }
    });

    it('supports multiple nodes locked simultaneously', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape');
      useFrameLockStore.getState().setLock('node2', 'frame1', 'enter');
      expect(useFrameLockStore.getState().locks.size).toBe(2);
    });
  });

  describe('isEscapeLocked', () => {
    it('returns true when node has escape lock for the frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape');
      expect(
        useFrameLockStore.getState().isEscapeLocked('node1', 'frame1'),
      ).toBe(true);
    });

    it('returns false for wrong frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape');
      expect(
        useFrameLockStore.getState().isEscapeLocked('node1', 'frame2'),
      ).toBe(false);
    });

    it('returns false when lock is enter kind', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter');
      expect(
        useFrameLockStore.getState().isEscapeLocked('node1', 'frame1'),
      ).toBe(false);
    });

    it('returns false when no lock exists', () => {
      expect(
        useFrameLockStore.getState().isEscapeLocked('node1', 'frame1'),
      ).toBe(false);
    });
  });

  describe('isEnterLocked', () => {
    it('returns true when node has enter lock for the frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter');
      expect(
        useFrameLockStore.getState().isEnterLocked('node1', 'frame1'),
      ).toBe(true);
    });

    it('returns false for wrong frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter');
      expect(
        useFrameLockStore.getState().isEnterLocked('node1', 'frame2'),
      ).toBe(false);
    });

    it('returns false when lock is escape kind', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape');
      expect(
        useFrameLockStore.getState().isEnterLocked('node1', 'frame1'),
      ).toBe(false);
    });
  });
});
