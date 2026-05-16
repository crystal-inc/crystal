import type { OperationResult, CreateComponentInput, CreateInstanceInput, NodeId } from '@repo/ai/bridge';
import { createComponent as opCreateComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { addVariant as opAddVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createInstance as opCreateInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { detachInstance as opDetachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance';

export function createComponentOps() {
  return {
    async createComponent(input: CreateComponentInput): Promise<OperationResult<{ setId: NodeId; variantIds: NodeId[] }>> {
      return opCreateComponent(input);
    },

    async addVariant(input: { setId: NodeId }): Promise<OperationResult<{ variantId: NodeId }>> {
      return opAddVariant(input);
    },

    async createInstance(input: CreateInstanceInput): Promise<OperationResult<{ instanceId: NodeId }>> {
      return opCreateInstance(input);
    },

    async detachInstance(input: { instanceId: NodeId }): Promise<OperationResult> {
      return opDetachInstance(input);
    },
  };
}
