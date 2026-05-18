/**
 * Canonical typed operations — single source of truth for workspace mutations.
 * This barrel is what `WorkspaceSurface.actions` exposes; callers in apps/web
 * import from here too. The `interactive/` subdirectory is NOT re-exported —
 * convenience helpers there are app-internal.
 */
import type { Operation, OperationResult } from '@repo/workspace/surface';

import { insertNode } from './insertNode';
import { insertNodeAtPoint } from './insertNodeAtPoint';
import { createFrameWithPreset } from './createFrameWithPreset';
import { moveNode } from './moveNode';
import { wrapInContainer } from './wrapInContainer';
import { applyAutoLayout } from './applyAutoLayout';
import { unwrapContainer } from './unwrapContainer';
import { addAutoLayoutToFrame } from './addAutoLayoutToFrame';
import { removeAutoLayoutFromFrame } from './removeAutoLayoutFromFrame';
import { toggleAutoLayout } from './toggleAutoLayout';
import { setEscapeLock, setEnterLock, clearLocks } from './locks';
import { createComponent } from './component-nodes/createComponent';
import { addVariant } from './component-nodes/addVariant';
import { createInstance } from './component-nodes/createInstance';
import { detachInstance } from './component-nodes/detachInstance';
import { applyVariable } from './variables/applyVariable';
import { clearVariableBinding } from './variables/clearVariableBinding';
import { convertNodeType } from './convertNodeType';

async function dispatch(op: Operation): Promise<OperationResult> {
  switch (op.kind) {
    case 'insertNode': return insertNode(op.input);
    case 'insertNodeAtPoint': return insertNodeAtPoint(op.input);
    case 'createFrameWithPreset': return createFrameWithPreset(op.input);
    case 'moveNode': return moveNode(op.input);
    case 'wrapInContainer': return wrapInContainer(op.input);
    case 'applyAutoLayout': return applyAutoLayout(op.input);
    case 'unwrapContainer': return unwrapContainer(op.input);
    case 'addAutoLayoutToFrame': return addAutoLayoutToFrame(op.input);
    case 'removeAutoLayoutFromFrame': return removeAutoLayoutFromFrame(op.input);
    case 'toggleAutoLayout': return toggleAutoLayout(op.input);
    case 'setEscapeLock': return setEscapeLock(op.input);
    case 'setEnterLock': return setEnterLock(op.input);
    case 'clearLocks': return clearLocks(op.input);
    case 'createComponent': return createComponent(op.input);
    case 'addVariant': return addVariant(op.input);
    case 'createInstance': return createInstance(op.input);
    case 'detachInstance': return detachInstance(op.input);
    case 'applyVariable': return applyVariable(op.input);
    case 'clearVariableBinding': return clearVariableBinding(op.input);
    case 'convertNodeType': return convertNodeType(op.input);
    default: {
      void (op as never);
      return { ok: false, error: { code: 'unknown-op', message: 'unknown op kind' } };
    }
  }
}

export {
  insertNode,
  insertNodeAtPoint,
  createFrameWithPreset,
  moveNode,
  wrapInContainer,
  applyAutoLayout,
  unwrapContainer,
  addAutoLayoutToFrame,
  removeAutoLayoutFromFrame,
  toggleAutoLayout,
  setEscapeLock,
  setEnterLock,
  clearLocks,
  createComponent,
  addVariant,
  createInstance,
  detachInstance,
  applyVariable,
  clearVariableBinding,
  convertNodeType,
  dispatch,
};
