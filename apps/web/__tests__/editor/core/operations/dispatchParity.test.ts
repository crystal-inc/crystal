import { describe, it, expect } from 'vitest';
import type { Operation } from '@repo/workspace/operations';
import { dispatch } from '@/features/editor/core/operations';

/**
 * Parity guard: every `Operation` kind in the union MUST have a matching
 * `dispatch` case. We don't have an active WorkspaceDoc here, so most ops
 * return `{ ok: false, error.code: 'no-doc' }` — that's fine. The ONLY error
 * code that signals a wiring gap is `'unknown-op'` (the dispatch default
 * branch). This test fails the moment a new union case lands without a
 * dispatch case.
 *
 * `MINIMAL_INPUTS` is a per-kind map of structurally-valid minimal inputs.
 * It is itself a `Record<Operation['kind'], …>`, so adding a new kind to the
 * union forces a compile error here until the entry is added — the test can't
 * silently skip a kind.
 */
const MINIMAL_INPUTS: { [K in Operation['kind']]: Extract<Operation, { kind: K }>['input'] } = {
  insertNode: { parentId: null, node: { type: 'rect' } },
  insertNodeAtPoint: { worldX: 0, worldY: 0, node: { type: 'rect' } },
  createPresetFrame: { preset: { name: 'P', width: 100, height: 100 }, position: { x: 0, y: 0 } },
  moveNode: { nodeId: 'n', newParentId: null },
  wrapInContainer: { nodeIds: ['n'] },
  unwrapContainer: { nodeIds: ['n'] },
  applyAutoLayout: { nodeIds: ['n'] },
  removeAutoLayout: { nodeIds: ['n'] },
  toggleAutoLayout: { nodeIds: ['n'] },
  setEscapeLock: { nodeId: 'n', parentId: 'p' },
  setEnterLock: { nodeId: 'n', parentId: 'p' },
  clearLocks: { nodeId: 'n' },
  createComponent: { nodeIds: ['n'] },
  addVariant: { setId: 's' },
  createInstance: { componentSetId: 's', position: { x: 0, y: 0 } },
  detachInstance: { instanceId: 'i' },
  applyVariable: { nodeId: 'n', variablePath: 'p', variableSetId: 's' },
  clearVariableBinding: { nodeId: 'n', target: { kind: 'fill' } },
  convertNodeType: { nodeIds: ['n'], targetType: 'frame' },
  removeNode: { nodeIds: ['n'] },
  reorderChildren: { parentId: null, orderedChildIds: ['n'] },
  updateComponent: { nodeId: 'n', key: 'transform', patch: {} },
  insertCollectionItem: { nodeId: 'n', collection: 'fills', item: {} },
  updateCollectionItem: { nodeId: 'n', collection: 'fills', index: 0, patch: {} },
  removeCollectionItem: { nodeId: 'n', collection: 'fills', index: 0 },
  setTextContent: { nodeId: 'n', text: 'x' },
  moveSelection: { nodeIds: ['n'], anchorId: 'n', targetParentId: null, dropIndex: 0 },
  renameSelection: { nodeIds: ['n'], pattern: 'X' },
  alignSelection: { nodeIds: ['n'], axis: 'horizontal', anchor: 'start' },
  distributeSelection: { nodeIds: ['n'], axis: 'horizontal' },
  duplicateNodes: { nodeIds: ['n'] },
  applyTextMark: { nodeIds: ['n'], markName: 'fontSize', value: 12 },
  applyParagraphAttr: { nodeIds: ['n'], attrName: 'textAlign', value: 'center' },
  applyListKind: { nodeIds: ['n'], kind: 'bullet' },
  wrapVariantInComponentSet: { variantId: 'n' },
  createVariableSet: { set: { id: 's', name: 'S', variables: {} } },
  setVariable: {
    setId: 's',
    path: 'p',
    variable: { name: 'p', type: 'color', value: { type: 'color', source: '#fff' } },
  },
  removeVariable: { setId: 's', path: 'p' },
  renameVariable: { setId: 's', oldPath: 'a', newPath: 'b' },
  createVariableCollection: { collection: { id: 'c', name: 'C', modeIds: [] } },
  addVariableMode: { mode: { id: 'm', name: 'M', group: 'c', selectedSets: [] } },
  setActiveVariableMode: { collectionId: 'c', modeId: 'm' },
};

const KINDS = Object.keys(MINIMAL_INPUTS) as Operation['kind'][];

describe('dispatch parity', () => {
  it.each(KINDS)('routes %s to a real op (not unknown-op)', async (kind) => {
    const op = { kind, input: MINIMAL_INPUTS[kind] } as Operation;
    const result = await dispatch(op);
    expect(result.error?.code).not.toBe('unknown-op');
  });
});
