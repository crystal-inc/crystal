import type { WorkspaceActions } from '@repo/workspace/surface';
import {
  invokeWorkspaceOperation,
  type WorkspaceOperationContext,
} from '@/features/editor/core/workspace/workspaceOperationContext';
/**
 * Canonical typed operations — single source of truth for workspace mutations.
 * This barrel is what `WorkspaceSurface.actions` exposes; product callers
 * import from here too. The `interactive/` subdirectory is NOT re-exported —
 * convenience helpers there are app-internal.
 */
import type { Operation, OperationResult } from '@repo/workspace/operations';

import { insertNode } from './insertNode';
import { insertNodeAtPoint } from './insertNodeAtPoint';
import { createPresetFrame } from './createPresetFrame';
import { moveNode } from './moveNode';
import { wrapInContainer } from './wrapInContainer';
import { unwrapContainer } from './unwrapContainer';
import { applyAutoLayout } from './applyAutoLayout';
import { removeAutoLayout } from './removeAutoLayout';
import { toggleAutoLayout } from './toggleAutoLayout';
import { setEscapeLock, setEnterLock, clearLocks } from './locks';
import { createComponent } from './component-nodes/createComponent';
import { addVariant } from './component-nodes/addVariant';
import { createInstance } from './component-nodes/createInstance';
import {
  detachInstance,
  detachInstances,
} from './component-nodes/detachInstance';
import { setInstanceProperty } from './component-nodes/setInstanceProperty';
import {
  resetInstance,
  resetInstanceOverrideGroup,
} from './component-nodes/resetInstance';
import {
  addComponentProperty,
  editComponentProperty,
  deleteComponentProperty,
} from './component-nodes/componentPropertyDefs';
import { setComponentPropertyRef } from './component-nodes/setComponentPropertyRef';
import { applyToken } from './values/applyToken';
import { clearTokenBinding } from './values/clearTokenBinding';
import { convertNodeType } from './convertNodeType';
import { removeNode } from './removeNode';
import { reorderChildren } from './reorderChildren';
import { updateComponent } from './updateComponent';
import { updateNode } from './updateNode';
import { setConstraints } from './setConstraints';
import { setLayoutGrids } from './setLayoutGrids';
import {
  insertCollectionItem,
  updateCollectionItem,
  removeCollectionItem,
} from './collectionItems';
import { replaceCollectionItems } from './replaceCollectionItems';
import { duplicateNodes } from './duplicateNodes';
import { moveSelection } from './moveSelection';
import { renameSelection } from './renameSelection';
import { alignSelection } from './alignSelection';
import { distributeSelection } from './distributeSelection';
import { applyTextMark } from './text/applyTextMark';
import { applyParagraphAttr } from './text/applyParagraphAttr';
import { applyListKind } from './text/applyListKind';
import { wrapVariantInComponentSet } from './component-nodes/wrapVariantInComponentSetOp';
import { setTextContent } from './text/setTextContent';
import {
  createTokenSet,
  setToken,
  removeToken,
  renameToken,
  createTokenThemeGroup,
  addTokenTheme,
  setActiveTokenTheme,
} from './values/authoring';

async function dispatch(
  op: Operation,
  context?: WorkspaceOperationContext,
): Promise<OperationResult> {
  switch (op.kind) {
    case 'insertNode':
      return insertNode(op.input, context);
    case 'insertNodeAtPoint':
      return insertNodeAtPoint(op.input, context);
    case 'createPresetFrame':
      return createPresetFrame(op.input, context);
    case 'moveNode':
      return moveNode(op.input, context);
    case 'wrapInContainer':
      return wrapInContainer(op.input, context);
    case 'unwrapContainer':
      return unwrapContainer(op.input, context);
    case 'applyAutoLayout':
      return applyAutoLayout(op.input, context);
    case 'removeAutoLayout':
      return removeAutoLayout(op.input, context);
    case 'toggleAutoLayout':
      return toggleAutoLayout(op.input, context);
    case 'setEscapeLock':
      return setEscapeLock(op.input);
    case 'setEnterLock':
      return setEnterLock(op.input);
    case 'clearLocks':
      return clearLocks(op.input);
    case 'createComponent':
      return createComponent(op.input, context);
    case 'addVariant':
      return addVariant(op.input, context);
    case 'createInstance':
      return createInstance(op.input, context);
    case 'detachInstance':
      return detachInstance(op.input, context);
    case 'setInstanceProperty':
      return setInstanceProperty(op.input, context);
    case 'addComponentProperty':
      return addComponentProperty(op.input, context);
    case 'editComponentProperty':
      return editComponentProperty(op.input, context);
    case 'deleteComponentProperty':
      return deleteComponentProperty(op.input, context);
    case 'setComponentPropertyRef':
      return setComponentPropertyRef(op.input, context);
    case 'applyToken':
      return applyToken(op.input, context);
    case 'clearTokenBinding':
      return clearTokenBinding(op.input, context);
    case 'convertNodeType':
      return convertNodeType(op.input, context);
    case 'removeNode':
      return removeNode(op.input, context);
    case 'reorderChildren':
      return reorderChildren(op.input, context);
    case 'updateComponent':
      return updateComponent(op.input, context);
    case 'updateNode':
      return updateNode(op.input, context);
    case 'insertCollectionItem':
      return insertCollectionItem(op.input, context);
    case 'updateCollectionItem':
      return updateCollectionItem(op.input, context);
    case 'removeCollectionItem':
      return removeCollectionItem(op.input, context);
    case 'replaceCollectionItems':
      return replaceCollectionItems(op.input, context);
    case 'setTextContent':
      return setTextContent(op.input, context);
    case 'moveSelection':
      return moveSelection(op.input, context);
    case 'renameSelection':
      return renameSelection(op.input, context);
    case 'alignSelection':
      return alignSelection(op.input, context);
    case 'distributeSelection':
      return distributeSelection(op.input, context);
    case 'duplicateNodes':
      return duplicateNodes(op.input, context);
    case 'applyTextMark':
      return applyTextMark(op.input, context);
    case 'applyParagraphAttr':
      return applyParagraphAttr(op.input, context);
    case 'applyListKind':
      return applyListKind(op.input, context);
    case 'wrapVariantInComponentSet':
      return wrapVariantInComponentSet(op.input, context);
    case 'createTokenSet':
      return createTokenSet(op.input, context);
    case 'setToken':
      return setToken(op.input, context);
    case 'removeToken':
      return removeToken(op.input, context);
    case 'renameToken':
      return renameToken(op.input, context);
    case 'createThemeGroup':
      return createTokenThemeGroup(op.input, context);
    case 'addTheme':
      return addTokenTheme(op.input, context);
    case 'setActiveTheme':
      return setActiveTokenTheme(op.input, context);
    default: {
      void (op as never);
      return {
        ok: false,
        error: { code: 'unknown-op', message: 'unknown op kind' },
      };
    }
  }
}

export {
  insertNode,
  insertNodeAtPoint,
  createPresetFrame,
  moveNode,
  wrapInContainer,
  unwrapContainer,
  applyAutoLayout,
  removeAutoLayout,
  toggleAutoLayout,
  setEscapeLock,
  setEnterLock,
  clearLocks,
  createComponent,
  addVariant,
  createInstance,
  detachInstance,
  detachInstances,
  setInstanceProperty,
  resetInstance,
  resetInstanceOverrideGroup,
  addComponentProperty,
  editComponentProperty,
  deleteComponentProperty,
  setComponentPropertyRef,
  applyToken,
  clearTokenBinding,
  convertNodeType,
  removeNode,
  reorderChildren,
  updateComponent,
  updateNode,
  setConstraints,
  setLayoutGrids,
  insertCollectionItem,
  updateCollectionItem,
  removeCollectionItem,
  replaceCollectionItems,
  duplicateNodes,
  moveSelection,
  renameSelection,
  alignSelection,
  distributeSelection,
  applyTextMark,
  applyParagraphAttr,
  applyListKind,
  wrapVariantInComponentSet,
  setTextContent,
  createTokenSet,
  setToken,
  removeToken,
  renameToken,
  createTokenThemeGroup,
  addTokenTheme,
  setActiveTokenTheme,
  dispatch,
};

/** Complete explicit action-bound surface; no standalone wrapper borrows an ambient batch. */
export function createBoundWorkspaceActions(
  context: WorkspaceOperationContext,
): WorkspaceActions {
  return {
    insertNode: (input) =>
      invokeWorkspaceOperation(context, () => insertNode(input, context)),
    insertNodeAtPoint: (input) =>
      invokeWorkspaceOperation(context, () =>
        insertNodeAtPoint(input, context),
      ),
    createPresetFrame: (input) =>
      invokeWorkspaceOperation(context, () =>
        createPresetFrame(input, context),
      ),
    moveNode: (input) =>
      invokeWorkspaceOperation(context, () => moveNode(input, context)),
    wrapInContainer: (input) =>
      invokeWorkspaceOperation(context, () => wrapInContainer(input, context)),
    applyAutoLayout: (input) =>
      invokeWorkspaceOperation(context, () => applyAutoLayout(input, context)),
    removeAutoLayout: (input) =>
      invokeWorkspaceOperation(context, () => removeAutoLayout(input, context)),
    toggleAutoLayout: (input) =>
      invokeWorkspaceOperation(context, () => toggleAutoLayout(input, context)),
    setEscapeLock: (input) =>
      invokeWorkspaceOperation(context, () => setEscapeLock(input)),
    setEnterLock: (input) =>
      invokeWorkspaceOperation(context, () => setEnterLock(input)),
    clearLocks: (input) =>
      invokeWorkspaceOperation(context, () => clearLocks(input)),
    createComponent: (input) =>
      invokeWorkspaceOperation(context, () => createComponent(input, context)),
    addVariant: (input) =>
      invokeWorkspaceOperation(context, () => addVariant(input, context)),
    createInstance: (input) =>
      invokeWorkspaceOperation(context, () => createInstance(input, context)),
    detachInstance: (input) =>
      invokeWorkspaceOperation(context, () => detachInstance(input, context)),
    setInstanceProperty: (input) =>
      invokeWorkspaceOperation(context, () =>
        setInstanceProperty(input, context),
      ),
    addComponentProperty: (input) =>
      invokeWorkspaceOperation(context, () =>
        addComponentProperty(input, context),
      ),
    editComponentProperty: (input) =>
      invokeWorkspaceOperation(context, () =>
        editComponentProperty(input, context),
      ),
    deleteComponentProperty: (input) =>
      invokeWorkspaceOperation(context, () =>
        deleteComponentProperty(input, context),
      ),
    setComponentPropertyRef: (input) =>
      invokeWorkspaceOperation(context, () =>
        setComponentPropertyRef(input, context),
      ),
    applyToken: (input) =>
      invokeWorkspaceOperation(context, () => applyToken(input, context)),
    clearTokenBinding: (input) =>
      invokeWorkspaceOperation(context, () =>
        clearTokenBinding(input, context),
      ),
    unwrapContainer: (input) =>
      invokeWorkspaceOperation(context, () => unwrapContainer(input, context)),
    convertNodeType: (input) =>
      invokeWorkspaceOperation(context, () => convertNodeType(input, context)),
    removeNode: (input) =>
      invokeWorkspaceOperation(context, () => removeNode(input, context)),
    reorderChildren: (input) =>
      invokeWorkspaceOperation(context, () => reorderChildren(input, context)),
    updateComponent: (input) =>
      invokeWorkspaceOperation(context, () => updateComponent(input, context)),
    updateNode: (input) =>
      invokeWorkspaceOperation(context, () => updateNode(input, context)),
    insertCollectionItem: (input) =>
      invokeWorkspaceOperation(context, () =>
        insertCollectionItem(input, context),
      ),
    updateCollectionItem: (input) =>
      invokeWorkspaceOperation(context, () =>
        updateCollectionItem(input, context),
      ),
    removeCollectionItem: (input) =>
      invokeWorkspaceOperation(context, () =>
        removeCollectionItem(input, context),
      ),
    replaceCollectionItems: (input) =>
      invokeWorkspaceOperation(context, () =>
        replaceCollectionItems(input, context),
      ),
    setTextContent: (input) =>
      invokeWorkspaceOperation(context, () => setTextContent(input, context)),
    moveSelection: (input) =>
      invokeWorkspaceOperation(context, () => moveSelection(input, context)),
    renameSelection: (input) =>
      invokeWorkspaceOperation(context, () => renameSelection(input, context)),
    alignSelection: (input) =>
      invokeWorkspaceOperation(context, () => alignSelection(input, context)),
    distributeSelection: (input) =>
      invokeWorkspaceOperation(context, () =>
        distributeSelection(input, context),
      ),
    duplicateNodes: (input) =>
      invokeWorkspaceOperation(context, () => duplicateNodes(input, context)),
    applyTextMark: (input) =>
      invokeWorkspaceOperation(context, () => applyTextMark(input, context)),
    applyParagraphAttr: (input) =>
      invokeWorkspaceOperation(context, () =>
        applyParagraphAttr(input, context),
      ),
    applyListKind: (input) =>
      invokeWorkspaceOperation(context, () => applyListKind(input, context)),
    wrapVariantInComponentSet: (input) =>
      invokeWorkspaceOperation(context, () =>
        wrapVariantInComponentSet(input, context),
      ),
    createTokenSet: (input) =>
      invokeWorkspaceOperation(context, () => createTokenSet(input, context)),
    setToken: (input) =>
      invokeWorkspaceOperation(context, () => setToken(input, context)),
    removeToken: (input) =>
      invokeWorkspaceOperation(context, () => removeToken(input, context)),
    renameToken: (input) =>
      invokeWorkspaceOperation(context, () => renameToken(input, context)),
    createTokenThemeGroup: (input) =>
      invokeWorkspaceOperation(context, () =>
        createTokenThemeGroup(input, context),
      ),
    addTokenTheme: (input) =>
      invokeWorkspaceOperation(context, () => addTokenTheme(input, context)),
    setActiveTokenTheme: (input) =>
      invokeWorkspaceOperation(context, () =>
        setActiveTokenTheme(input, context),
      ),
    dispatch: (input) =>
      invokeWorkspaceOperation(context, () => dispatch(input, context)),
  };
}
