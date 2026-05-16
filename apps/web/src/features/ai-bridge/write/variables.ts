import type { OperationResult, ApplyVariableInput, ClearBindingInput } from '@repo/ai/bridge';
import type { BindingTarget } from '@repo/engine/variables';
import { applyVariable as opApplyVariable, clearBindingAt as opClearBindingAt } from '@/features/editor/core/operations/variables/apply';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';

function ok(): OperationResult {
  return { ok: true };
}

function fail(code: string, message: string): OperationResult {
  return { ok: false, error: { code, message } };
}

/**
 * Converts the bridge's simplified target shape to the engine's BindingTarget.
 * The bridge only carries { kind, field? } — enough to express the most common
 * slots (transform fields, cornerRadius, appearance). Collection-keyed targets
 * (fill, stroke, effect) require an itemKey which isn't in the bridge input;
 * those fall through to undefined and applyVariable will use default fan-out.
 */
function toBridgeTarget(raw: ApplyVariableInput['target']): BindingTarget | undefined {
  if (!raw) return undefined;
  const { kind, field } = raw;
  if (kind === 'transform' && field) return { kind: 'transform', field: field as BindingTarget & { kind: 'transform' } extends { field: infer F } ? F : never };
  if (kind === 'appearance' && field === 'opacity') return { kind: 'appearance', field: 'opacity' };
  if (kind === 'appearance-visibility') return { kind: 'appearance-visibility' };
  if (kind === 'cornerRadius' && field) return { kind: 'cornerRadius', field: field as BindingTarget & { kind: 'cornerRadius' } extends { field: infer F } ? F : never };
  if (kind === 'text' && field) return { kind: 'text', field: field as BindingTarget & { kind: 'text' } extends { field: infer F } ? F : never };
  if (kind === 'layout' && field) return { kind: 'layout', field: field as BindingTarget & { kind: 'layout' } extends { field: infer F } ? F : never };
  return undefined;
}

/**
 * Converts the bridge's simplified target shape to a BindingTarget for
 * clearBindingAt. For collection-keyed targets (fill, stroke, effect) the
 * bridge doesn't carry the itemKey, so those cannot be cleared this way —
 * callers should prefer clearVariableBinding for named targets only.
 */
function toClearTarget(raw: ClearBindingInput['target']): BindingTarget | null {
  const { kind, field } = raw;
  if (kind === 'transform' && field) return { kind: 'transform', field: field as BindingTarget & { kind: 'transform' } extends { field: infer F } ? F : never };
  if (kind === 'appearance' && field === 'opacity') return { kind: 'appearance', field: 'opacity' };
  if (kind === 'appearance-visibility') return { kind: 'appearance-visibility' };
  if (kind === 'cornerRadius' && field) return { kind: 'cornerRadius', field: field as BindingTarget & { kind: 'cornerRadius' } extends { field: infer F } ? F : never };
  if (kind === 'text' && field) return { kind: 'text', field: field as BindingTarget & { kind: 'text' } extends { field: infer F } ? F : never };
  if (kind === 'layout' && field) return { kind: 'layout', field: field as BindingTarget & { kind: 'layout' } extends { field: infer F } ? F : never };
  return null;
}

export function createVariableOps() {
  return {
    async applyVariable(input: ApplyVariableInput): Promise<OperationResult> {
      try {
        const doc = getCurrentDoc();
        if (!doc) return fail('apply-variable-failed', 'No active workspace document');

        const variableStore = doc.variableStore;
        const variable = variableStore.getVariable(input.variableSetId, input.variablePath);
        if (!variable) {
          return fail('apply-variable-failed', `Variable not found: ${input.variableSetId}/${input.variablePath}`);
        }

        const target = toBridgeTarget(input.target);
        const applied = opApplyVariable(
          input.nodeId,
          { name: input.variablePath, type: variable.type },
          { variableStore },
          target ? { target } : undefined,
        );

        if (!applied) return fail('apply-variable-failed', 'No compatible binding target on this node');
        return ok();
      } catch (e) {
        return fail('apply-variable-failed', e instanceof Error ? e.message : String(e));
      }
    },

    async clearVariableBinding(input: ClearBindingInput): Promise<OperationResult> {
      try {
        const target = toClearTarget(input.target);
        if (!target) {
          return fail('clear-binding-failed', `Cannot map target kind "${input.target.kind}" to a BindingTarget without an item key`);
        }
        opClearBindingAt(input.nodeId, target);
        return ok();
      } catch (e) {
        return fail('clear-binding-failed', e instanceof Error ? e.message : String(e));
      }
    },
  };
}
