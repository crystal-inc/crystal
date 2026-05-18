import { describe, it, expect, beforeEach, vi } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'
import { useFrameLockStore } from '@/features/editor/core/stores/frameLock'
import { useSceneStore } from '@/features/editor/core/stores/scene'

type Bounds = { x: number; y: number; width: number; height: number }

// Mutable position map — tests can change node positions mid-test
const nodeBounds: Record<string, Bounds> = {}

function resetBounds() {
  nodeBounds['node1'] = { x: 50, y: 50, width: 100, height: 100 }        // inside frame
  nodeBounds['nodeOutside'] = { x: 500, y: 500, width: 100, height: 100 } // outside frame
  nodeBounds['frame1'] = { x: 0, y: 0, width: 300, height: 300 }
}

vi.mock('@repo/engine/geometry', () => ({
  getNodeWorldBounds: vi.fn((_graph, nodeId: string) => {
    return nodeBounds[nodeId] ?? { x: 0, y: 0, width: 0, height: 0 }
  }),
  overlapsFrame: vi.fn((itemBounds: Bounds, frameBounds: Bounds, _threshold: number) => {
    const cx = itemBounds.x + itemBounds.width / 2
    const cy = itemBounds.y + itemBounds.height / 2
    return (
      cx >= frameBounds.x &&
      cx <= frameBounds.x + frameBounds.width &&
      cy >= frameBounds.y &&
      cy <= frameBounds.y + frameBounds.height
    )
  }),
}))

vi.mock('@repo/renderer/config', () => ({
  DROP_OVERLAP_THRESHOLD: 0.5,
}))

import {
  setEscapeLock,
  setEnterLock,
  tryReleaseFrameLock,
  clearLocks,
} from '@/features/editor/core/operations/locks'

function mockGraph(nodes: string[]) {
  const nodeMap = new Map(nodes.map((id) => [id, { id, type: id.startsWith('frame') ? 'frame' : 'rect' }]))
  return {
    getNode: (id: string) => nodeMap.get(id),
    getVersion: () => 0,
  }
}

describe('lock operations', () => {
  beforeEach(async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
    useFrameLockStore.setState({ locks: new Map() })
    useSceneStore.setState({ graph: mockGraph(['node1', 'nodeOutside', 'frame1']) as any })
    resetBounds()
  })

  describe('setEscapeLock', () => {
    it('sets escape lock when node overlaps frame', async () => {
      await setEscapeLock({ nodeId: 'node1', parentId: 'frame1' })
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame1')).toBe(true)
    })

    it('does not set escape lock when node does not overlap frame', async () => {
      await setEscapeLock({ nodeId: 'nodeOutside', parentId: 'frame1' })
      expect(useFrameLockStore.getState().locks.has('nodeOutside')).toBe(false)
    })
  })

  describe('setEnterLock', () => {
    it('sets enter lock when node does NOT overlap frame', async () => {
      await setEnterLock({ nodeId: 'nodeOutside', parentId: 'frame1' })
      expect(useFrameLockStore.getState().isEnterLocked('nodeOutside', 'frame1')).toBe(true)
    })

    it('does not set enter lock when node already overlaps frame', async () => {
      await setEnterLock({ nodeId: 'node1', parentId: 'frame1' })
      expect(useFrameLockStore.getState().locks.has('node1')).toBe(false)
    })
  })

  describe('tryReleaseFrameLock', () => {
    it('releases escape lock when node no longer overlaps frame', () => {
      useFrameLockStore.getState().setLock('nodeOutside', 'frame1', 'escape')
      tryReleaseFrameLock('nodeOutside')
      expect(useFrameLockStore.getState().locks.has('nodeOutside')).toBe(false)
    })

    it('keeps escape lock when node still overlaps frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      tryReleaseFrameLock('node1')
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame1')).toBe(true)
    })

    it('releases enter lock when node now overlaps frame', () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'enter')
      tryReleaseFrameLock('node1')
      expect(useFrameLockStore.getState().locks.has('node1')).toBe(false)
    })

    it('keeps enter lock when node does not yet overlap frame', () => {
      useFrameLockStore.getState().setLock('nodeOutside', 'frame1', 'enter')
      tryReleaseFrameLock('nodeOutside')
      expect(useFrameLockStore.getState().isEnterLocked('nodeOutside', 'frame1')).toBe(true)
    })

    it('does nothing when no lock exists', () => {
      tryReleaseFrameLock('node1')
      expect(useFrameLockStore.getState().locks.size).toBe(0)
    })

    it('clears lock when frame node no longer exists', () => {
      useFrameLockStore.getState().setLock('node1', 'deletedFrame', 'escape')
      tryReleaseFrameLock('node1')
      expect(useFrameLockStore.getState().locks.has('node1')).toBe(false)
    })

    it('clears lock when node itself no longer exists', () => {
      useFrameLockStore.getState().setLock('deletedNode', 'frame1', 'escape')
      tryReleaseFrameLock('deletedNode')
      expect(useFrameLockStore.getState().locks.has('deletedNode')).toBe(false)
    })
  })

  describe('clearLocks', () => {
    it('clears any lock for a node', async () => {
      useFrameLockStore.getState().setLock('node1', 'frame1', 'escape')
      await clearLocks({ nodeId: 'node1' })
      expect(useFrameLockStore.getState().locks.has('node1')).toBe(false)
    })
  })

  // ─── Full flow scenarios ───────────────────────────────────────────────────

  describe('flow: item inside frame → reparent out via hierarchy → canvas drag', () => {
    it('lock stays while item still over frame, releases when dragged away', async () => {
      // Setup: node1 is inside frame1 (x:50,y:50 inside 0,0,300,300)

      // 1. User reparents node1 out of frame1 in layer tree → escape lock
      await setEscapeLock({ nodeId: 'node1', parentId: 'frame1' })
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame1')).toBe(true)

      // 2. User starts dragging on canvas, node still overlaps frame → lock STAYS
      tryReleaseFrameLock('node1')
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame1')).toBe(true)

      // 3. User drags node to edge of frame, still overlapping → lock STAYS
      nodeBounds['node1'] = { x: 200, y: 200, width: 100, height: 100 } // center 250,250 — still inside
      tryReleaseFrameLock('node1')
      expect(useFrameLockStore.getState().isEscapeLocked('node1', 'frame1')).toBe(true)

      // 4. User drags node fully outside frame → lock RELEASES
      nodeBounds['node1'] = { x: 400, y: 400, width: 100, height: 100 } // center 450,450 — outside
      tryReleaseFrameLock('node1')
      expect(useFrameLockStore.getState().locks.has('node1')).toBe(false)
    })
  })

  describe('flow: item outside frame → reparent into frame via hierarchy → canvas drag', () => {
    it('lock stays while item still outside frame, releases when dragged inside', async () => {
      // Setup: nodeOutside is outside frame1 (x:500,y:500 outside 0,0,300,300)

      // 1. User reparents nodeOutside into frame1 in layer tree → enter lock
      await setEnterLock({ nodeId: 'nodeOutside', parentId: 'frame1' })
      expect(useFrameLockStore.getState().isEnterLocked('nodeOutside', 'frame1')).toBe(true)

      // 2. User starts dragging on canvas, node still outside frame → lock STAYS
      tryReleaseFrameLock('nodeOutside')
      expect(useFrameLockStore.getState().isEnterLocked('nodeOutside', 'frame1')).toBe(true)

      // 3. User drags node closer but still outside → lock STAYS
      nodeBounds['nodeOutside'] = { x: 350, y: 350, width: 100, height: 100 } // center 400,400 — outside
      tryReleaseFrameLock('nodeOutside')
      expect(useFrameLockStore.getState().isEnterLocked('nodeOutside', 'frame1')).toBe(true)

      // 4. User drags node inside the frame → lock RELEASES
      nodeBounds['nodeOutside'] = { x: 50, y: 50, width: 100, height: 100 } // center 100,100 — inside
      tryReleaseFrameLock('nodeOutside')
      expect(useFrameLockStore.getState().locks.has('nodeOutside')).toBe(false)
    })
  })
})
