import { useWorkspaceSceneContext } from '@/features/editor/core/hooks/useWorkspaceSceneContext';
import { useCallback, useMemo } from 'react';
import type { SceneTarget } from '@repo/engine/scene';
import { getNodeAwareResolutionSnapshot } from '@repo/workspace';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  resolveTokenValue,
  asTokenResolutionContext,
  type TokenValue,
} from '@repo/engine/tokens';
import {
  useScenePageId,
  useSceneWithVersion,
} from '@/features/editor/core/hooks';
import { setNumericPropertySource } from '@/features/editor/core/operations/values';
import { useTokenVersion } from '@/features/editor/core/tokens';
import {
  compositeBindingPath,
  type CompositeProperty,
} from '@/features/editor/core/values/binding';
import { useNodeValueSources } from '@/features/editor/core/values/hooks';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { PickedToken } from '@/features/tokens/picker/components/TokenPickerBody';
import { useBindingSurfaces, type BindingSurfaces } from './useBindingSurfaces';

export interface CompositeTokenBinding extends BindingSurfaces {
  readonly available: boolean;
  readonly property: CompositeProperty;
  readonly sceneTarget?: SceneTarget;
  readonly boundPath: string | null;
  /** The parts the bound Token defines, resolved through aliases; empty when unbound or unresolved. */
  readonly definedParts: ReadonlySet<string>;
  readonly pick: (token: PickedToken) => void;
  readonly detach: () => void;
  /** Re-applies the bound Token, dropping every override. */
  readonly reset: () => void;
}

const NO_PARTS: ReadonlySet<string> = new Set();

/** A node's composite style (Typography, Shadow or Stroke) and its surfaces. */
export function useCompositeTokenBinding({
  nodeId,
  property,
  currentValue,
}: {
  readonly nodeId: string | undefined;
  readonly property: CompositeProperty;
  readonly currentValue: TokenValue | null;
}): CompositeTokenBinding {
  const scene = useWorkspaceSceneContext();
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const tokenVersion = useTokenVersion();
  const { version: sceneVersion } = useSceneWithVersion();
  const sceneTarget = useMemo<SceneTarget | undefined>(
    () => (nodeId ? { kind: 'node', nodeId } : undefined),
    [nodeId],
  );
  const sources = useNodeValueSources(nodeId ?? '');
  const available = !!nodeId;
  const boundPath = compositeBindingPath(sources, property);

  const write = useCallback(
    async (text: string | null) => {
      if (!nodeId || !pageId) return false;
      const result = await setNumericPropertySource({
        doc,
        captureSelection: scene?.captureSelection,
        pageId,
        sceneTarget: { kind: 'node', nodeId },
        target: { kind: 'composite', property },
        text,
      });
      if (!result.ok) {
        notify(result.error?.message ?? 'Token binding failed', {
          severity: 'error',
        });
      }
      return result.ok;
    },
    [doc, nodeId, pageId, property, scene],
  );

  const surfaces = useBindingSurfaces({
    currentValue: available ? currentValue : null,
    bind: (token) => write(`{${token.name}}`),
  });
  const { closePicker } = surfaces;

  const definedParts = useMemo(() => {
    if (boundPath === null || !pageId || !sceneTarget) return NO_PARTS;
    const snapshot = getNodeAwareResolutionSnapshot(doc, pageId, sceneTarget);
    const winner = snapshot.flatContext.get(boundPath);
    if (!winner) return NO_PARTS;
    const result = resolveTokenValue(
      { type: winner.type, source: `{${boundPath}}` } as TokenValue,
      winner.type,
      asTokenResolutionContext(
        snapshot.flatContext,
        doc.tokenStore.getBaseFontSize(),
      ),
    );
    if (
      result.kind !== 'Resolved' ||
      typeof result.value !== 'object' ||
      result.value === null ||
      Array.isArray(result.value)
    ) {
      return NO_PARTS;
    }
    return new Set(
      Object.entries(result.value)
        .filter(([, part]) => part !== undefined)
        .map(([key]) => key),
    );
    // Versions invalidate stable document and graph references, including ancestry overrides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundPath, doc, pageId, sceneTarget, sceneVersion, tokenVersion]);

  return {
    ...surfaces,
    available,
    property,
    sceneTarget,
    boundPath,
    definedParts,
    pick: (token) => {
      void write(`{${token.name}}`);
    },
    detach: () => {
      void write(null);
      closePicker();
    },
    reset: () => {
      if (boundPath !== null) void write(`{${boundPath}}`);
    },
  };
}
