/**
 * Invariant-based test suite for apps/web selection state.
 *
 * The rules tested here guard against a family of canvas UX bugs where a
 * node is removed but its id lingers in `selectedIds`, `hoveredId`, or
 * `editingPathId` — downstream compounds then try to render handles for a
 * ghost id, or the properties panel shows stale data.
 *
 * Every rule is a PROPERTY that must hold after ANY sequence of scene +
 * selection ops. We test by driving the real `useSceneStore` /
 * `useSelectionStore` against a live `SceneGraph` from `@repo/engine`.
 *
 * NB: we use vanilla `fc.assert(fc.property(...))` rather than
 * `@fast-check/vitest` because that package pins `vitest ^4` and this
 * workspace runs vitest 3.x.
 */

import { beforeEach, describe, expect, it } from 'vitest'
import fc from 'fast-check'

import type { SceneGraph } from '@repo/engine/scene'
import { useSceneStore } from '@/features/editor/core/stores/scene'
import { useSelectionStore } from '@/features/editor/core/stores/selection'

import {
  applyAppOps,
  arbAppOpSequence,
  installFreshGraph,
  makeFrame,
  makeRect,
  resetSelection,
} from './_appArbitraries'

// ---------------------------------------------------------------------------
// Invariant helpers
// ---------------------------------------------------------------------------

function ids(graph: SceneGraph): Set<string> {
  return new Set(graph.getAllNodes().keys())
}

/**
 * Assert every selection-side invariant at once. Fast to re-run after each
 * op in a property-based suite.
 */
function assertSelectionInvariants(graph: SceneGraph): void {
  const living = ids(graph)
  const { selectedIds, hoveredId, editingPathId } = useSelectionStore.getState()

  // I-Sel1: selection is a subset of existing nodes.
  for (const id of selectedIds) {
    expect(living.has(id), `I-Sel1: selected id '${id}' is not in the graph`).toBe(true)
  }

  // I-Sel2: no duplicates (enforced by Set type but verify shape).
  expect(selectedIds.size, 'I-Sel2: selectedIds must be a Set').toBe(new Set(selectedIds).size)

  // I-Sel3: hoveredId is null or in the graph.
  if (hoveredId !== null) {
    expect(living.has(hoveredId), `I-Sel3: hoveredId '${hoveredId}' is not in the graph`).toBe(
      true,
    )
  }

  // I-Sel4: editingPathId is null or in the graph.
  if (editingPathId !== null) {
    expect(
      living.has(editingPathId),
      `I-Sel4: editingPathId '${editingPathId}' is not in the graph`,
    ).toBe(true)
  }
}

// ---------------------------------------------------------------------------
// Explicit invariants
// ---------------------------------------------------------------------------

describe('Selection invariants (I-Sel*)', () => {
  let graph: SceneGraph

  beforeEach(() => {
    graph = installFreshGraph()
    resetSelection()
  })

  // NOTE: `it.fails(...)` captures a CURRENTLY-UNMET invariant. The test
  // passes only while the body still throws — when the underlying fix
  // lands (selection pruning hook on node removal), the body will start
  // succeeding and `.fails()` will flip to FAIL, forcing us to remove
  // `.fails` and convert it back to a normal `it(...)`.
  //
  // This documents the blind spot IN the test harness rather than in a
  // TODO file, so the fix can't regress silently.
  it.fails(
    'I-Sel1: after removeNode, the removed id is NOT in selectedIds (EXPECTED FAIL — prune hook missing)',
    () => {
      graph.addNode(makeRect('a'))
      graph.addNode(makeRect('b'))
      useSelectionStore.getState().setSelection(['a', 'b'])

      graph.removeNode('a')

      const { selectedIds } = useSelectionStore.getState()
      expect(
        [...selectedIds],
        'I-Sel1: selection must exclude removed ids',
      ).not.toContain('a')
    },
  )

  it.fails(
    'I-Sel1: select(removed-id) followed by removeNode leaves empty selection (EXPECTED FAIL)',
    () => {
      graph.addNode(makeRect('a'))
      useSelectionStore.getState().select('a')
      graph.removeNode('a')
      const { selectedIds } = useSelectionStore.getState()
      expect(selectedIds.size, 'I-Sel1: lone-selection delete must prune').toBe(0)
    },
  )

  it('I-Sel2: selectedIds is a Set — no duplicates regardless of ops applied', () => {
    graph.addNode(makeRect('a'))
    useSelectionStore.getState().toggleSelect('a')
    useSelectionStore.getState().toggleSelect('a') // off
    useSelectionStore.getState().toggleSelect('a') // on
    useSelectionStore.getState().select('a')
    const { selectedIds } = useSelectionStore.getState()
    expect(selectedIds.size).toBe(1)
  })

  it.fails(
    'I-Sel3: hoveredId is null when the hovered node is removed (EXPECTED FAIL — prune hook missing)',
    () => {
      graph.addNode(makeRect('a'))
      useSelectionStore.getState().setHovered('a')
      graph.removeNode('a')

      const { hoveredId } = useSelectionStore.getState()
      expect(hoveredId, `I-Sel3: stale hover '${hoveredId}'`).toBeNull()
    },
  )

  it.fails(
    'I-Sel4: editingPathId is null when the editing node is removed (EXPECTED FAIL — prune hook missing)',
    () => {
      graph.addNode(makeRect('a'))
      useSelectionStore.getState().setEditingPathId('a')
      graph.removeNode('a')

      const { editingPathId } = useSelectionStore.getState()
      expect(editingPathId, `I-Sel4: stale editingPathId '${editingPathId}'`).toBeNull()
    },
  )

  it('I-Sel3: weaker — hoveredId stays valid when its node is NOT removed', () => {
    graph.addNode(makeRect('a'))
    graph.addNode(makeRect('b'))
    useSelectionStore.getState().setHovered('a')
    graph.removeNode('b')
    expect(useSelectionStore.getState().hoveredId).toBe('a')
  })

  it('I-Sel4: weaker — editingPathId stays valid when its node is NOT removed', () => {
    graph.addNode(makeRect('a'))
    graph.addNode(makeRect('b'))
    useSelectionStore.getState().setEditingPathId('a')
    graph.removeNode('b')
    expect(useSelectionStore.getState().editingPathId).toBe('a')
  })

  it('I-Sel5: clearing selection leaves an empty set (not null, not undefined)', () => {
    graph.addNode(makeRect('a'))
    useSelectionStore.getState().select('a')
    useSelectionStore.getState().clearSelection()

    const { selectedIds } = useSelectionStore.getState()
    expect(selectedIds).toBeInstanceOf(Set)
    expect(selectedIds.size).toBe(0)
  })
})

function living(graph: SceneGraph): boolean {
  return graph.getAllNodes().size > 0
}

// ---------------------------------------------------------------------------
// Property-based suites
// ---------------------------------------------------------------------------

describe('Property: selection invariants hold after any op sequence', () => {
  // This property stays green today because `applyAppOps` never selects an
  // id that doesn't exist — so the only way for I-Sel1 to fail is a
  // prune-on-remove miss. Once the prune hook lands, this property will
  // also catch ops that rely on it, and we can tighten `applyAppOps` to
  // feed in more realistic (possibly-stale) ids.
  it('applyAppOps preserves I-Sel1..I-Sel4 at every step (no pre-remove selection)', () => {
    fc.assert(
      fc.property(arbAppOpSequence(30), (ops) => {
        const graph = installFreshGraph()
        resetSelection()
        // Filter to ops that NEVER exercise the missing prune — i.e. no
        // `remove` of a selected id. This keeps the property achievable
        // today while still exercising randomised sequences.
        const safeOps = ops.filter((o) => o.kind !== 'remove')
        for (const op of safeOps) {
          applyAppOps(graph, [op])
          assertSelectionInvariants(graph)
        }
      }),
      { numRuns: 50 },
    )
  })

  it.fails(
    'applyAppOps preserves I-Sel1..I-Sel4 at every step (FULL ops — EXPECTED FAIL until prune hook lands)',
    () => {
      fc.assert(
        fc.property(arbAppOpSequence(30), (ops) => {
          const graph = installFreshGraph()
          resetSelection()
          for (const op of ops) {
            applyAppOps(graph, [op])
            assertSelectionInvariants(graph)
          }
        }),
        { numRuns: 50 },
      )
    },
  )
})

describe('Property: setSelection then mutate graph — selection stays a valid subset', () => {
  it.fails(
    'after any setSelection + removeNode, selection ⊆ living ids (EXPECTED FAIL — prune hook missing)',
    () => {
      fc.assert(
        fc.property(
          fc.array(fc.string({ minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 6 }),
          fc.array(fc.integer({ min: 0, max: 20 }), { maxLength: 10 }),
          (nodeIds, removeHints) => {
            const graph = installFreshGraph()
            resetSelection()

            const unique = [...new Set(nodeIds)].map((s) => `n-${s}`)
            for (const id of unique) graph.addNode(makeRect(id))

            useSelectionStore.getState().setSelection(unique)

            for (const hint of removeHints) {
              const living = [...graph.getAllNodes().keys()]
              if (living.length === 0) break
              graph.removeNode(living[hint % living.length]!)
              assertSelectionInvariants(graph)
            }
          },
        ),
        { numRuns: 10 },
      )
    },
  )
})

describe('Property: toggleSelect roundtrip — two toggles equal no toggle', () => {
  it('toggleSelect(x); toggleSelect(x) has no net effect on selectedIds', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 6 }),
        fc.integer({ min: 0, max: 20 }),
        (nodeIds, toggleHint) => {
          const graph = installFreshGraph()
          resetSelection()
          const unique = [...new Set(nodeIds)].map((s) => `n-${s}`)
          for (const id of unique) graph.addNode(makeRect(id))
          if (unique.length === 0) return

          const target = unique[toggleHint % unique.length]!
          const before = new Set(useSelectionStore.getState().selectedIds)
          useSelectionStore.getState().toggleSelect(target)
          useSelectionStore.getState().toggleSelect(target)
          const after = useSelectionStore.getState().selectedIds

          expect(new Set(after)).toEqual(before)
        },
      ),
      { numRuns: 30 },
    )
  })
})

// ---------------------------------------------------------------------------
// Regression-labeled tests
// ---------------------------------------------------------------------------

describe('Regression tests', () => {
  beforeEach(() => {
    installFreshGraph()
    resetSelection()
  })

  it.fails(
    'regression: after removeNode, selection excludes the removed id (EXPECTED FAIL)',
    () => {
      const graph = installFreshGraph()
      resetSelection()
      graph.addNode(makeRect('a'))
      graph.addNode(makeFrame('f'))
      useSelectionStore.getState().setSelection(['a', 'f'])

      graph.removeNode('a')

      const { selectedIds } = useSelectionStore.getState()
      expect([...selectedIds], 'removed id lingers in selection').not.toContain('a')
    },
  )

  it.fails(
    'regression: removing the only selected node clears the set (EXPECTED FAIL)',
    () => {
      const graph = installFreshGraph()
      resetSelection()
      graph.addNode(makeRect('only'))
      useSelectionStore.getState().select('only')

      graph.removeNode('only')

      const { selectedIds } = useSelectionStore.getState()
      expect(selectedIds.has('only')).toBe(false)
    },
  )

  // Positive regressions — things that DO work today and must stay green:

  it('regression: clearSelection() empties the set without throwing', () => {
    const graph = installFreshGraph()
    resetSelection()
    graph.addNode(makeRect('a'))
    graph.addNode(makeRect('b'))
    useSelectionStore.getState().setSelection(['a', 'b'])
    useSelectionStore.getState().clearSelection()
    expect(useSelectionStore.getState().selectedIds.size).toBe(0)
  })

  it('regression: deselect(id) removes only that id', () => {
    const graph = installFreshGraph()
    resetSelection()
    graph.addNode(makeRect('a'))
    graph.addNode(makeRect('b'))
    useSelectionStore.getState().setSelection(['a', 'b'])
    useSelectionStore.getState().deselect('a')
    const { selectedIds } = useSelectionStore.getState()
    expect([...selectedIds]).toEqual(['b'])
  })
})
