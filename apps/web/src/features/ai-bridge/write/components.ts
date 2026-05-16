import type { OperationResult, CreateComponentInput, CreateInstanceInput, NodeId } from '@repo/ai/bridge';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { createComponent as opCreateComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { addVariant as opAddVariant } from '@/features/editor/core/operations/component-nodes/addVariant';
import { createInstance as opCreateInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { detachInstance as opDetachInstance } from '@/features/editor/core/operations/component-nodes/detachInstance';
import { hasComponent } from '@repo/engine/nodes';

function ok<T>(data?: T): OperationResult<T> {
  return { ok: true, data };
}

function fail<T = never>(code: string, message: string): OperationResult<T> {
  return { ok: false, error: { code, message } };
}

export function createComponentOps() {
  return {
    /**
     * Creates a component from the given node ids.
     *
     * The real `createComponent()` reads from the selection store, so we set
     * the selection to `input.nodeIds` before calling it, then restore the
     * prior selection. The returned `setId` + `variantIds` are read from the
     * scene graph after the operation completes.
     */
    async createComponent(input: CreateComponentInput): Promise<OperationResult<{ setId: NodeId; variantIds: NodeId[] }>> {
      try {
        const selection = useSelectionStore.getState();
        const graph = requireGraph();

        const prevIds = [...selection.selectedIds];
        selection.setSelection(input.nodeIds);
        await opCreateComponent();

        // After createComponent, selection points at the newly-created variant.
        // Its parent is the ComponentSet — that's our setId.
        const newSelectedIds = [...useSelectionStore.getState().selectedIds];
        const variantId = newSelectedIds[0];
        if (!variantId) {
          selection.setSelection(prevIds);
          return fail('create-component-failed', 'createComponent did not select a variant');
        }

        const variant = graph.getNode(variantId);
        const setId = variant?.parentId;
        if (!setId) {
          selection.setSelection(prevIds);
          return fail('create-component-failed', 'Could not determine component set id');
        }

        const setNode = graph.getNode(setId);
        if (!setNode || !hasComponent(setNode, 'componentSet')) {
          selection.setSelection(prevIds);
          return fail('create-component-failed', 'Parent is not a ComponentSet');
        }

        const variantIds = [...graph.getChildIds(setId)];
        selection.setSelection(prevIds);
        return ok({ setId, variantIds });
      } catch (e) {
        return fail('create-component-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async addVariant(input: { setId: NodeId }): Promise<OperationResult<{ variantId: NodeId }>> {
      try {
        const graph = requireGraph();
        const beforeIds = new Set(graph.getChildIds(input.setId));
        opAddVariant(input.setId);
        const afterIds = graph.getChildIds(input.setId);
        const newId = afterIds.find((id) => !beforeIds.has(id));
        if (!newId) return fail('add-variant-failed', 'No new variant was created');
        return ok({ variantId: newId });
      } catch (e) {
        return fail('add-variant-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async createInstance(input: CreateInstanceInput): Promise<OperationResult<{ instanceId: NodeId }>> {
      try {
        const instanceId = opCreateInstance(input.componentSetId, input.position, input.variantId);
        if (!instanceId) return fail('create-instance-failed', 'createInstance returned null');
        return ok({ instanceId });
      } catch (e) {
        return fail('create-instance-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async detachInstance(input: { instanceId: NodeId }): Promise<OperationResult> {
      try {
        opDetachInstance(input.instanceId);
        return ok();
      } catch (e) {
        return fail('detach-instance-failed', e instanceof Error ? e.message : String(e));
      }
    },
  };
}
