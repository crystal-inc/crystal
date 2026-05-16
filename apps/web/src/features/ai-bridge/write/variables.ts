import type { OperationResult, ApplyVariableInput, ClearBindingInput } from '@repo/ai/bridge';
import { applyVariable as opApplyVariable } from '@/features/editor/core/operations/variables/applyVariable';
import { clearVariableBinding as opClearVariableBinding } from '@/features/editor/core/operations/variables/clearVariableBinding';

export function createVariableOps() {
  return {
    async applyVariable(input: ApplyVariableInput): Promise<OperationResult> {
      return opApplyVariable(input);
    },

    async clearVariableBinding(input: ClearBindingInput): Promise<OperationResult> {
      return opClearVariableBinding(input);
    },
  };
}
