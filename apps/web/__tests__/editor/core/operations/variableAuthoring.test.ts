import { describe, it, expect, beforeEach } from 'vitest'
import { WorkspaceTesting } from '@repo/workspace/testing'
import type { WorkspaceDoc } from '@repo/workspace'
import type { Variable, VariableSet, VariableMode, VariableCollection } from '@repo/engine/variables'
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc'

import {
  createVariableSet,
  setVariable,
  removeVariable,
  renameVariable,
  createVariableCollection,
  addVariableMode,
  setActiveVariableMode,
} from '@/features/editor/core/operations/variables/authoring'

function makeVariable(name: string, source: string): Variable {
  return { name, type: 'number', value: { type: 'number', source } }
}

describe('variable authoring ops (canonical)', () => {
  let doc: WorkspaceDoc

  beforeEach(async () => {
    doc = await WorkspaceTesting.open({ workspaceId: `test-${crypto.randomUUID()}` })
    setCurrentDoc(doc)
  })

  describe('createVariableSet', () => {
    it('adds a set the store can read back', async () => {
      const set: VariableSet = { id: 'set-1', name: 'Tokens', variables: {} }
      const result = await createVariableSet({ set })

      expect(result.ok).toBe(true)
      expect(doc.variableStore.getSet('set-1')?.name).toBe('Tokens')
    })

    it('fails with no-doc when no document is mounted', async () => {
      setCurrentDoc(null)
      const result = await createVariableSet({ set: { id: 's', name: 'X', variables: {} } })
      expect(result.ok).toBe(false)
      expect(result.error?.code).toBe('no-doc')
    })
  })

  describe('setVariable', () => {
    it('writes a variable retrievable via getVariable', async () => {
      await createVariableSet({ set: { id: 'set-1', name: 'Tokens', variables: {} } })

      const variable = makeVariable('spacing.base', '8')
      const result = await setVariable({ setId: 'set-1', path: 'spacing.base', variable })

      expect(result.ok).toBe(true)
      // The store derives `name` from the path leaf; assert on the value it
      // round-trips, which is what the op actually wrote.
      expect(doc.variableStore.getVariable('set-1', 'spacing.base')).toMatchObject({
        type: 'number',
        value: { type: 'number', source: '8' },
      })
    })
  })

  describe('removeVariable', () => {
    it('removes a variable so getVariable returns undefined', async () => {
      await createVariableSet({ set: { id: 'set-1', name: 'Tokens', variables: {} } })
      await setVariable({ setId: 'set-1', path: 'spacing.base', variable: makeVariable('spacing.base', '8') })

      const result = await removeVariable({ setId: 'set-1', path: 'spacing.base' })

      expect(result.ok).toBe(true)
      expect(doc.variableStore.getVariable('set-1', 'spacing.base')).toBeUndefined()
    })
  })

  describe('renameVariable', () => {
    it('moves the variable to the new path and returns ok', async () => {
      await createVariableSet({ set: { id: 'set-1', name: 'Tokens', variables: {} } })
      await setVariable({ setId: 'set-1', path: 'old.path', variable: makeVariable('old.path', '8') })

      const result = await renameVariable({ setId: 'set-1', oldPath: 'old.path', newPath: 'new.path' })

      expect(result.ok).toBe(true)
      expect(doc.variableStore.getVariable('set-1', 'old.path')).toBeUndefined()
      // Moved entry keeps its value; name is re-derived from the new path leaf.
      expect(doc.variableStore.getVariable('set-1', 'new.path')?.value).toMatchObject({
        type: 'number',
        source: '8',
      })
    })

    it('fails with rename-conflict when the new path already exists', async () => {
      await createVariableSet({ set: { id: 'set-1', name: 'Tokens', variables: {} } })
      await setVariable({ setId: 'set-1', path: 'a', variable: makeVariable('a', '1') })
      await setVariable({ setId: 'set-1', path: 'b', variable: makeVariable('b', '2') })

      const result = await renameVariable({ setId: 'set-1', oldPath: 'a', newPath: 'b' })

      expect(result.ok).toBe(false)
      expect(result.error?.code).toBe('rename-conflict')
      // both still present — no partial mutation
      expect(doc.variableStore.getVariable('set-1', 'a')?.name).toBe('a')
      expect(doc.variableStore.getVariable('set-1', 'b')?.name).toBe('b')
    })
  })

  describe('createVariableCollection', () => {
    it('adds a collection the store can read back', async () => {
      const collection: VariableCollection = { id: 'col-1', name: 'Theme', modeIds: [] }
      const result = await createVariableCollection({ collection })

      expect(result.ok).toBe(true)
      expect(doc.variableStore.getVariableCollection('col-1')?.name).toBe('Theme')
    })
  })

  describe('addVariableMode', () => {
    it('adds a mode the store can read back', async () => {
      const mode: VariableMode = { id: 'mode-1', name: 'Light', group: 'theme', selectedSets: [] }
      const result = await addVariableMode({ mode })

      expect(result.ok).toBe(true)
      expect(doc.variableStore.getVariableMode('mode-1')?.name).toBe('Light')
    })
  })

  describe('setActiveVariableMode', () => {
    it('sets the active mode for a collection', async () => {
      await addVariableMode({ mode: { id: 'mode-1', name: 'Light', group: 'theme', selectedSets: [] } })
      await createVariableCollection({ collection: { id: 'col-1', name: 'Theme', modeIds: ['mode-1'] } })

      const result = await setActiveVariableMode({ collectionId: 'col-1', modeId: 'mode-1' })

      expect(result.ok).toBe(true)
      expect(doc.variableStore.getActiveVariableModes().get('col-1')).toBe('mode-1')
    })
  })
})
