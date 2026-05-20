import type { Operation } from '@repo/ai/bridge';
import type { SceneGraphLike } from '@repo/engine';
import type { DraftScene } from '../DraftScene';
import { applyInsertNode, applyAddVariant, applyCreateInstance, applyCreateComponent } from './newNode';
import { applyMoveNode, applyWrapInContainer, applyDetachInstance } from './structural';
import { applyApplyAutoLayout, applyRemoveAutoLayout, applyToggleAutoLayout, applyApplyVariable, applyClearVariableBinding } from './overrides';
import { applySetEscapeLock, applySetEnterLock, applyClearLocks } from './invisible';

export function applyOpToDraft(op: Operation, draft: DraftScene, scene: SceneGraphLike): void {
  switch (op.kind) {
    case 'insertNode':       return applyInsertNode(op, draft, scene);
    case 'addVariant':       return applyAddVariant(op, draft, scene);
    case 'createInstance':   return applyCreateInstance(op, draft, scene);
    case 'createComponent':  return applyCreateComponent(op, draft, scene);

    // Group B (Task 4)
    case 'moveNode':         return applyMoveNode(op, draft, scene);
    case 'wrapInContainer':  return applyWrapInContainer(op, draft, scene);
    case 'detachInstance':   return applyDetachInstance(op, draft, scene);

    // Group C (Task 5)
    case 'applyAutoLayout':       return applyApplyAutoLayout(op, draft, scene);
    case 'removeAutoLayout':      return applyRemoveAutoLayout(op, draft, scene);
    case 'toggleAutoLayout':      return applyToggleAutoLayout(op, draft, scene);
    case 'applyVariable':         return applyApplyVariable(op, draft, scene);
    case 'clearVariableBinding':  return applyClearVariableBinding(op, draft, scene);

    // Group D (Task 5)
    case 'setEscapeLock':         return applySetEscapeLock(op, draft, scene);
    case 'setEnterLock':          return applySetEnterLock(op, draft, scene);
    case 'clearLocks':            return applyClearLocks(op, draft, scene);

    default: {
      // Exhaustiveness check
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
}
