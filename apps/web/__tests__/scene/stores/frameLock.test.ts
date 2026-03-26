import { describe, it, expect, beforeEach } from 'vitest'
import { useFrameLockStore } from '@/features/editor/scene/stores/frameLock'

describe('frameLock store', () => {
  beforeEach(() => {
    useFrameLockStore.setState({ locks: new Map() })
  })

  it('starts with no locks', () => {
    expect(useFrameLockStore.getState().locks.size).toBe(0)
  })

  describe('setLock / clearLock', () => {
    it('sets an escape lock', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      const lock = useFrameLockStore.getState().locks.get('node1')
      expect(lock).toEqual({ frameId: 'frame1', kind: 'escape' })
    })

    it('sets an enter lock', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter')
      const lock = useFrameLockStore.getState().locks.get('node1')
      expect(lock).toEqual({ frameId: 'frame1', kind: 'enter' })
    })

    it('overwrites previous lock for same node', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      useFrameLockStore.getState().setLock('node1', 'frame2', 'enter')
      const lock = useFrameLockStore.getState().locks.get('node1')
      expect(lock).toEqual({ frameId: 'frame2', kind: 'enter' })
    })

    it('clears a lock', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      useFrameLockStore.getState().clearLock('node1')
      expect(useFrameLockStore.getState().locks.has('node1')).toBe(false)
    })

    it('clearing non-existent lock is safe', () => {
      useFrameLockStore.getState().clearLock('nonexistent')
      expect(useFrameLockStore.getState().locks.size).toBe(0)
    })

    it('supports multiple nodes locked simultaneously', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      useFrameLockStore.getState().setLock('node2', 'frame1', 'enter')
      expect(useFrameLockStore.getState().locks.size).toBe(2)
    })
  })

  describe('isEscapeLocked', () => {
    it('returns true when node has escape lock for the frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame1')).toBe(true)
    })

    it('returns false for wrong frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame2')).toBe(false)
    })

    it('returns false when lock is enter kind', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter')
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame1')).toBe(false)
    })

    it('returns false when no lock exists', () => {
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame1')).toBe(false)
    })
  })

  describe('isEnterLocked', () => {
    it('returns true when node has enter lock for the frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter')
      expect(useFrameLockStore.getState().isEnterLocked('node1', 'frame1')).toBe(true)
    })

    it('returns false for wrong frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter')
      expect(useFrameLockStore.getState().isEnterLocked('node1', 'frame2')).toBe(false)
    })

    it('returns false when lock is escape kind', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      expect(useFrameLockStore.getState().isEnterLocked('node1', 'frame1')).toBe(false)
    })
  })
})
