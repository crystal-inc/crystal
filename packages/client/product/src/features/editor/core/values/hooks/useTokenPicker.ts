import { useWorkspaceSceneContext } from '../../hooks/useWorkspaceSceneContext';
import { useSceneGraph } from '../../hooks/useSelectedScene';
import { useCallback, useMemo, useState, type MouseEvent } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  bindingTargetKey,
  type BindingTarget,
  type TokenType,
  isPropertySourceTarget,
} from '@repo/engine/tokens';
import { sceneTargetKey, type SceneTarget } from '@repo/engine/scene';
import {
  applyToken,
  clearBindingAt,
  setNumericPropertySource,
} from '@/features/editor/core/operations/values';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { submitWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useCanvasSceneStore } from '@/features/editor/core/hooks/useCanvasState';
import { useNodeValueSources } from './useNodeValueSources';
import { getBindingForTarget } from '@/features/editor/core/values/sources/valueSources';

/**
 * State machine shared by every input that surfaces a `{token}` pill +
 * picker popover — ColorInput, PropertyInput, TokenDraftField, etc. The
 * hook wraps:
 *
 *  - looking up the current binding for `(nodeId, target)`
 *  - tracking the anchor rect so callers can position a TokenPicker
 *  - bind / detach actions that also close the popover
 *
 * Returning `undefined` binding when either `nodeId` or `target` is absent
 * keeps the call sites' conditional rendering tidy.
 */
export function useTokenPicker(
  nodeId: string | undefined,
  target: BindingTarget | undefined,
  sceneTarget?: SceneTarget,
) {
  const bindings = useNodeValueSources(nodeId ?? '');
  const scene = useWorkspaceSceneContext();
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const pageId = useScenePageId();
  const sceneVersion = useCanvasSceneStore((state) => state.version);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const exactSceneTarget = useMemo(
    () =>
      sceneTarget ?? (nodeId ? ({ kind: 'node', nodeId } as const) : undefined),
    [nodeId, sceneTarget],
  );
  const exactSceneTargetKey = exactSceneTarget
    ? sceneTargetKey(exactSceneTarget)
    : '';
  const targetKey = target ? bindingTargetKey(target) : '';
  const binding = useMemo(() => {
    if (!nodeId || !target) return undefined;
    if (pageId && exactSceneTarget && isPropertySourceTarget(target)) {
      return doc.valueSourceIndex.getSource({
        pageId,
        sceneTarget: exactSceneTarget,
        bindingTarget: target,
      });
    }
    return getBindingForTarget(bindings, target);
    // Stable semantic keys keep this lookup reactive without depending on
    // freshly allocated target objects from the panel presentation model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    bindings,
    doc,
    exactSceneTargetKey,
    nodeId,
    pageId,
    sceneVersion,
    targetKey,
  ]);

  const openPicker = useCallback((e: MouseEvent) => {
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }, []);

  const closePicker = useCallback(() => setAnchorRect(null), []);

  const bind = useCallback(
    async (token: { name: string; type: TokenType }) => {
      if (!nodeId || !target || !exactSceneTarget) {
        return {
          ok: false as const,
          error: {
            code: 'missing-scene-target',
            message: 'Token binding target is unavailable',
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
          notify(result.error.message, { severity: 'error' });
          return result;
        }
        const result = await setNumericPropertySource({
          doc,
          captureSelection: scene?.captureSelection,
          pageId,
          sceneTarget: exactSceneTarget,
          target,
          text: `{${token.name}}`,
        });
        if (!result.ok) {
          notify(result.error?.message ?? 'Token binding failed', {
            severity: 'error',
          });
          return result;
        }
        setAnchorRect(null);
        return result;
      }
      try {
        const applied = await submitWorkspaceAction(
          doc,
          'Bind token',
          () =>
            applyToken(
              nodeId,
              token,
              { tokenStore: doc.tokenStore, graph: graph ?? undefined },
              { target },
            ),
          scene?.captureSelection,
        );
        if (!applied) {
          const result = {
            ok: false as const,
            error: {
              code: 'unsupported-token-binding',
              message: 'This token cannot be bound to the selected Property',
            },
          };
          notify(result.error.message, { severity: 'error' });
          return result;
        }
        setAnchorRect(null);
        return { ok: true as const };
      } catch (error) {
        const result = {
          ok: false as const,
          error: {
            code: 'token-binding-failed',
            message:
              error instanceof Error ? error.message : 'Token binding failed',
          },
        };
        notify(result.error.message, { severity: 'error' });
        return result;
      }
    },
    [nodeId, target, exactSceneTarget, doc, pageId, graph, scene],
  );

  const setSource = useCallback(
    async (source: string) => {
      if (
        !nodeId ||
        !target ||
        !exactSceneTarget ||
        !isPropertySourceTarget(target) ||
        !pageId
      ) {
        const result = {
          ok: false as const,
          error: {
            code: 'missing-scene-target',
            message: 'Property source target is not in the active workspace',
          },
        };
        notify(result.error.message, { severity: 'error' });
        return result;
      }
      const result = await setNumericPropertySource({
        doc,
        captureSelection: scene?.captureSelection,
        pageId,
        sceneTarget: exactSceneTarget,
        target,
        text: source,
      });
      if (!result.ok) {
        notify(result.error?.message ?? 'Unable to set Property source', {
          severity: 'error',
        });
        return result;
      }
      setAnchorRect(null);
      return result;
    },
    [doc, exactSceneTarget, nodeId, pageId, target, scene],
  );

  const detach = useCallback(() => {
    if (nodeId && target && exactSceneTarget) {
      if (isPropertySourceTarget(target)) {
        if (!pageId) return;
        setNumericPropertySource({
          doc,
          captureSelection: scene?.captureSelection,
          pageId,
          sceneTarget: exactSceneTarget,
          target,
          text: null,
        }).catch((e) => console.error('Unbind token failed:', e));
        setAnchorRect(null);
        return;
      }
      submitWorkspaceAction(
        doc,
        'Unbind token',
        () => {
          if (graph) clearBindingAt(nodeId, target, graph);
        },
        scene?.captureSelection,
      ).catch((e) => console.error('Unbind token failed:', e));
    }
    setAnchorRect(null);
  }, [nodeId, target, exactSceneTarget, doc, pageId, graph, scene]);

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
