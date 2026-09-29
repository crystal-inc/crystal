import { useCallback, useMemo } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { resolveTokenValue, type TokenValue } from '@repo/engine/tokens';
import { useScenePageId } from '@/features/editor/core/hooks';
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
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  const tokenVersion = useTokenVersion();
  const sources = useNodeValueSources(nodeId ?? '');
  const available = !!nodeId;
  const boundPath = compositeBindingPath(sources, property);

  const write = useCallback(
    async (text: string | null) => {
      if (!nodeId || !pageId) return false;
      const result = await setNumericPropertySource({
        doc,
        pageId,
        sceneTarget: { kind: 'node', nodeId },
        target: { kind: 'composite', property },
        text,
      });
      if (!result.ok) {
        notify(result.error?.message ?? 'Token binding failed', { error: true });
      }
      return result.ok;
    },
    [doc, nodeId, pageId, property],
  );

  const surfaces = useBindingSurfaces({
    currentValue: available ? currentValue : null,
    bind: (token) => void write(`{${token.name}}`),
  });
  const { closePicker } = surfaces;

  const definedParts = useMemo(() => {
    if (boundPath === null) return NO_PARTS;
    // The flat context names the winning Token for the path; the resolution
    // context resolves it (through aliases) with the document's base font size.
    const winner = doc.tokenStore.getFlatContext().get(boundPath);
    if (!winner) return NO_PARTS;
    const result = resolveTokenValue(
      { type: winner.type, source: `{${boundPath}}` } as TokenValue,
      winner.type,
      doc.tokenStore.getFlatResolutionContext(),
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
    // `tokenVersion` stands in for the flat context, which is read, not subscribed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundPath, doc, tokenVersion]);

  return {
    ...surfaces,
    available,
    property,
    boundPath,
    definedParts,
    pick: (token) => {
      void write(`{${token.name}}`).then((ok) => {
        if (ok) closePicker();
      });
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
