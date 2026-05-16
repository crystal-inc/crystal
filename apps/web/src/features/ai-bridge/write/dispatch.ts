import type { Operation, OperationResult, OperationsAPI } from '@repo/ai/bridge';

export function createDispatch(ops: Omit<OperationsAPI, 'dispatch'>): (op: Operation) => Promise<OperationResult> {
  return async (op: Operation): Promise<OperationResult> => {
    switch (op.kind) {
      case 'insertNode': return ops.insertNode(op.input);
      case 'moveNode': return ops.moveNode(op.input);
      case 'wrapInFrame': return ops.wrapInFrame(op.input);
      case 'addAutoLayoutToFrame': return ops.addAutoLayoutToFrame(op.input);
      case 'removeAutoLayoutFromFrame': return ops.removeAutoLayoutFromFrame(op.input);
      case 'toggleAutoLayout': return ops.toggleAutoLayout(op.input);
      case 'setEscapeLock': return ops.setEscapeLock(op.input);
      case 'setEnterLock': return ops.setEnterLock(op.input);
      case 'clearLocks': return ops.clearLocks(op.input);
      case 'createComponent': return ops.createComponent(op.input);
      case 'addVariant': return ops.addVariant(op.input);
      case 'createInstance': return ops.createInstance(op.input);
      case 'detachInstance': return ops.detachInstance(op.input);
      case 'applyVariable': return ops.applyVariable(op.input);
      case 'clearVariableBinding': return ops.clearVariableBinding(op.input);
      default: {
        void (op as never);
        return { ok: false, error: { code: 'unknown-op', message: `Unknown op: ${(op as { kind: string }).kind}` } };
      }
    }
  };
}
