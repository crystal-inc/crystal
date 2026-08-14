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
import { applyVariable } from './values/applyVariable';
import { clearVariableBinding } from './values/clearVariableBinding';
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
  createVariableSet,
  setVariable,
  removeVariable,
  renameVariable,
  createVariableCollection,
  addVariableMode,
  setActiveVariableMode,
} from './values/authoring';

async function dispatch(op: Operation): Promise<OperationResult> {
  switch (op.kind) {
    case 'insertNode':
      return insertNode(op.input);
    case 'insertNodeAtPoint':
      return insertNodeAtPoint(op.input);
    case 'createPresetFrame':
      return createPresetFrame(op.input);
    case 'moveNode':
      return moveNode(op.input);
    case 'wrapInContainer':
      return wrapInContainer(op.input);
    case 'unwrapContainer':
      return unwrapContainer(op.input);
    case 'applyAutoLayout':
      return applyAutoLayout(op.input);
    case 'removeAutoLayout':
      return removeAutoLayout(op.input);
    case 'toggleAutoLayout':
      return toggleAutoLayout(op.input);
    case 'setEscapeLock':
      return setEscapeLock(op.input);
    case 'setEnterLock':
      return setEnterLock(op.input);
    case 'clearLocks':
      return clearLocks(op.input);
    case 'createComponent':
      return createComponent(op.input);
    case 'addVariant':
      return addVariant(op.input);
    case 'createInstance':
      return createInstance(op.input);
    case 'detachInstance':
      return detachInstance(op.input);
    case 'setInstanceProperty':
      return setInstanceProperty(op.input);
    case 'addComponentProperty':
      return addComponentProperty(op.input);
    case 'editComponentProperty':
      return editComponentProperty(op.input);
    case 'deleteComponentProperty':
      return deleteComponentProperty(op.input);
    case 'setComponentPropertyRef':
      return setComponentPropertyRef(op.input);
    case 'applyVariable':
      return applyVariable(op.input);
    case 'clearVariableBinding':
      return clearVariableBinding(op.input);
    case 'convertNodeType':
      return convertNodeType(op.input);
    case 'removeNode':
      return removeNode(op.input);
    case 'reorderChildren':
      return reorderChildren(op.input);
    case 'updateComponent':
      return updateComponent(op.input);
    case 'updateNode':
      return updateNode(op.input);
    case 'insertCollectionItem':
      return insertCollectionItem(op.input);
    case 'updateCollectionItem':
      return updateCollectionItem(op.input);
    case 'removeCollectionItem':
      return removeCollectionItem(op.input);
    case 'replaceCollectionItems':
      return replaceCollectionItems(op.input);
    case 'setTextContent':
      return setTextContent(op.input);
    case 'moveSelection':
      return moveSelection(op.input);
    case 'renameSelection':
      return renameSelection(op.input);
    case 'alignSelection':
      return alignSelection(op.input);
    case 'distributeSelection':
      return distributeSelection(op.input);
    case 'duplicateNodes':
      return duplicateNodes(op.input);
    case 'applyTextMark':
      return applyTextMark(op.input);
    case 'applyParagraphAttr':
      return applyParagraphAttr(op.input);
    case 'applyListKind':
      return applyListKind(op.input);
    case 'wrapVariantInComponentSet':
      return wrapVariantInComponentSet(op.input);
    case 'createVariableSet':
      return createVariableSet(op.input);
    case 'setVariable':
      return setVariable(op.input);
    case 'removeVariable':
      return removeVariable(op.input);
    case 'renameVariable':
      return renameVariable(op.input);
    case 'createVariableCollection':
      return createVariableCollection(op.input);
    case 'addVariableMode':
      return addVariableMode(op.input);
    case 'setActiveVariableMode':
      return setActiveVariableMode(op.input);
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
  applyVariable,
  clearVariableBinding,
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
  createVariableSet,
  setVariable,
  removeVariable,
  renameVariable,
  createVariableCollection,
  addVariableMode,
  setActiveVariableMode,
  dispatch,
};
