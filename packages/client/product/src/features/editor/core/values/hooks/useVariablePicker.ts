import { useCallback, useState, type MouseEvent } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { BindingTarget, VariableType } from '@repo/engine/variables';
import {
  applyVariable,
  clearBindingAt,
  setNumericPropertySource,
} from '@/features/editor/core/operations/values';
import { isPropertySourceTarget } from '@repo/engine/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useNodeValueSources } from './useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';

/**
 * State machine shared by every input that surfaces a `{variable}` pill +
 * picker popover — ColorInput, PropertyInput, VariableBindTrigger, etc. The
 * hook wraps:
 *
 *  - looking up the current binding for `(nodeId, target)`
 *  - tracking the anchor rect so callers can position a VariablePicker
 *  - bind / detach actions that also close the popover
 *
 * Returning `undefined` binding when either `nodeId` or `target` is absent
 * keeps the call sites' conditional rendering tidy.
 */
export function useVariablePicker(
  nodeId: string | undefined,
  target: BindingTarget | undefined,
) {
  const bindings = useNodeValueSources(nodeId ?? '');
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const binding =
    nodeId && target ? getBindingForTarget(bindings, target) : undefined;

  const openPicker = useCallback((e: MouseEvent) => {
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }, []);

  const closePicker = useCallback(() => setAnchorRect(null), []);

  const bind = useCallback(
    async (variable: { name: string; type: VariableType }) => {
      if (!nodeId || !target) {
        return {
          ok: false as const,
          error: {
            code: 'missing-scene-target',
            message: 'Variable binding target is unavailable',
          },
        };
      }
      if (isPropertySourceTarget(target)) {
        if (!pageId) {
          const result = {
            ok: false as const,
            error: {
              code: 'missing-scene-target',
              message: 'Property source target is not in the active workspace',
            },
          };
          notify(result.error.message, { error: true });
          return result;
        }
        const result = await setNumericPropertySource({
          doc,
          pageId,
          sceneTarget: { kind: 'node', nodeId },
          target,
          text: `{${variable.name}}`,
        });
        if (!result.ok) {
          notify(result.error?.message ?? 'Variable binding failed', {
            error: true,
          });
          return result;
        }
        setAnchorRect(null);
        return result;
      }
      try {
        const applied = await runWorkspaceAction(doc, 'Bind variable', () =>
          applyVariable(
            nodeId,
            variable,
            { variableStore: doc.variableStore },
            { target },
          ),
        );
        if (!applied) {
          const result = {
            ok: false as const,
            error: {
              code: 'unsupported-variable-binding',
              message: 'This variable cannot be bound to the selected Property',
            },
          };
          notify(result.error.message, { error: true });
          return result;
        }
        setAnchorRect(null);
        return { ok: true as const };
      } catch (error) {
        const result = {
          ok: false as const,
          error: {
            code: 'variable-binding-failed',
            message:
              error instanceof Error
                ? error.message
                : 'Variable binding failed',
          },
        };
        notify(result.error.message, { error: true });
        return result;
      }
    },
    [nodeId, target, doc, pageId],
  );

  const setSource = useCallback(
    async (source: string) => {
      if (!nodeId || !target || !isPropertySourceTarget(target) || !pageId) {
        const result = {
          ok: false as const,
          error: {
            code: 'missing-scene-target',
            message: 'Property source target is not in the active workspace',
          },
        };
        notify(result.error.message, { error: true });
        return result;
      }
      const result = await setNumericPropertySource({
        doc,
        pageId,
        sceneTarget: { kind: 'node', nodeId },
        target,
        text: source,
      });
      if (!result.ok) {
        notify(result.error?.message ?? 'Unable to set Property source', {
          error: true,
        });
        return result;
      }
      setAnchorRect(null);
      return result;
    },
    [doc, nodeId, pageId, target],
  );

  const detach = useCallback(() => {
    if (nodeId && target) {
      if (isPropertySourceTarget(target)) {
        if (!pageId) return;
        setNumericPropertySource({
          doc,
          pageId,
          sceneTarget: { kind: 'node', nodeId },
          target,
          text: null,
        }).catch((e) => console.error('Unbind variable failed:', e));
        setAnchorRect(null);
        return;
      }
      runWorkspaceAction(doc, 'Unbind variable', () => {
        clearBindingAt(nodeId, target);
      }).catch((e) => console.error('Unbind variable failed:', e));
    }
    setAnchorRect(null);
  }, [nodeId, target, doc, pageId]);

  return {
    binding,
    anchorRect,
    openPicker,
    closePicker,
    bind,
    setSource,
    detach,
  };
}
