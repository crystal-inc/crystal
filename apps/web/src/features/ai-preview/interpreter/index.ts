import type { Operation } from '@repo/ai/bridge';
import type { SceneGraphLike } from '@repo/engine';
import type { DraftScene } from '../DraftScene';
import { applyInsertNode, applyAddVariant, applyCreateInstance, applyCreateComponent } from './newNode';
import { applyMoveNode, applyWrapInContainer, applyDetachInstance } from './structural';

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
    case 'applyAutoLayout':
    case 'removeAutoLayout':
    case 'toggleAutoLayout':
    case 'applyVariable':
    case 'clearVariableBinding':
      return; // implemented in Task 5

    // Group D (Task 5)
    case 'setEscapeLock':
    case 'setEnterLock':
    case 'clearLocks':
      return; // no draft mutation by design

    default: {
      // Exhaustiveness check
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
}
