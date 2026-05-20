import { useMemo } from 'react';
import {
  useSceneStore,
  useSceneNodes,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { commonOrMixed } from '@/features/editor/core/utils/mixed';
import { getNodeAutoLayout, type LayoutConfig, type LayoutChildConfig } from '@repo/engine/layout';
import { applyAutoLayout as applyAutoLayoutOp } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout as removeAutoLayoutOp } from '@/features/editor/core/operations/removeAutoLayout';
import type { NodeId } from '@repo/engine/nodes';

/**
 * Reactive auto-layout bindings for a selection.
 *
 * `layout` is read via `commonOrMixed` — when every selected node carries the
 * same `LayoutConfig` shape, the caller sees one config; otherwise `MIXED`.
 * Writes that touch the layout config fan out to all ids in one `doc.atomic`
 * via the scene store's `updateComponent`. ADD/REMOVE go through the canonical
 * ops, which already handle the multi-id atomic boundary internally.
 */
export function useAutoLayout(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const doc = useWorkspaceDoc();
  const nodes = useSceneNodes(ids);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const layoutRead = commonOrMixed<LayoutConfig | null>(
    ids,
    (id) => {
      const n = nodeById.get(id);
      return n ? getNodeAutoLayout(n) ?? null : null;
    },
    (a, b) => {
      if (a === null && b === null) return true;
      if (a === null || b === null) return false;
      return (
        a.mode === b.mode &&
        a.gap === b.gap &&
        a.paddingTop === b.paddingTop &&
        a.paddingRight === b.paddingRight &&
        a.paddingBottom === b.paddingBottom &&
        a.paddingLeft === b.paddingLeft &&
        a.primaryAxisAlign === b.primaryAxisAlign &&
        a.crossAxisAlign === b.crossAxisAlign &&
        a.widthSizing === b.widthSizing &&
        a.heightSizing === b.heightSizing
      );
    },
  );

  const hasAutoLayout = layoutRead !== null && typeof layoutRead === 'object';
  const layout: LayoutConfig | null = hasAutoLayout ? (layoutRead as LayoutConfig) : null;

  const addAutoLayout = (mode?: LayoutConfig['mode']) =>
    applyAutoLayoutOp({
      nodeIds: ids as readonly NodeId[],
      ...(mode ? { config: { mode } } : {}),
    });

  const removeAutoLayout = () =>
    removeAutoLayoutOp({ nodeIds: ids as readonly NodeId[] });

  const writeLayout = (label: string, partial: Partial<LayoutConfig>) => {
    if (ids.length === 0) return;
    const graph = requireGraph();
    const apply = () => {
      for (const id of ids) {
        const fresh = graph.getNode(id)?.components.children?.layout;
        if (!fresh) continue;
        updateComponent(id, 'children', { layout: { ...fresh, ...partial } });
      }
    };
    if (ids.length === 1) {
      apply();
      return;
    }
    doc
      .atomic(label, apply)
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  const setLayoutProp = <K extends keyof LayoutConfig>(
    key: K,
    value: LayoutConfig[K],
  ) => {
    writeLayout(`Edit selection: ${String(key)}`, { [key]: value } as Partial<LayoutConfig>);
  };

  /** Patch multiple layout props in a single update — avoids the stale-closure
   *  race of two consecutive `setLayoutProp` calls (each spreading the same
   *  pre-update `layout`). */
  const patchLayout = (partial: Partial<LayoutConfig>) => {
    writeLayout('Edit selection: Auto-layout', partial);
  };

  return {
    hasAutoLayout,
    layout,
    addAutoLayout,
    removeAutoLayout,
    setMode: (mode: LayoutConfig['mode']) => setLayoutProp('mode', mode),
    setPrimaryAxisAlign: (align: LayoutConfig['primaryAxisAlign']) =>
      setLayoutProp('primaryAxisAlign', align),
    setCrossAxisAlign: (align: LayoutConfig['crossAxisAlign']) =>
      setLayoutProp('crossAxisAlign', align),
    setGap: (gap: number) => setLayoutProp('gap', gap),
    setPaddingTop: (v: number) => setLayoutProp('paddingTop', v),
    setPaddingRight: (v: number) => setLayoutProp('paddingRight', v),
    setPaddingBottom: (v: number) => setLayoutProp('paddingBottom', v),
    setPaddingLeft: (v: number) => setLayoutProp('paddingLeft', v),
    setWidthSizing: (v: LayoutConfig['widthSizing']) =>
      setLayoutProp('widthSizing', v),
    setHeightSizing: (v: LayoutConfig['heightSizing']) =>
      setLayoutProp('heightSizing', v),
    patchLayout,
    setUniformPadding: (v: number) => {
      writeLayout('Edit selection: Padding', {
        paddingTop: v,
        paddingRight: v,
        paddingBottom: v,
        paddingLeft: v,
      });
    },
  };
}

export function useLayoutChild(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const doc = useWorkspaceDoc();
  const nodes = useSceneNodes(ids);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const parentLayoutRead = commonOrMixed<LayoutConfig | null>(ids, (id) => {
    const n = nodeById.get(id);
    if (!n || !n.parentId) return null;
    const parent = useSceneStore.getState().getNode(n.parentId);
    return parent ? getNodeAutoLayout(parent) ?? null : null;
  });
  const layoutChildRead = commonOrMixed<LayoutChildConfig | null>(ids, (id) => {
    const n = nodeById.get(id);
    return n ? (n.components.layoutChild ?? null) : null;
  });

  const isInsideAutoLayout =
    typeof parentLayoutRead === 'object' && parentLayoutRead !== null;
  const parentLayout: LayoutConfig | null = isInsideAutoLayout
    ? (parentLayoutRead as LayoutConfig)
    : null;
  const layoutChild: LayoutChildConfig | null =
    layoutChildRead && typeof layoutChildRead === 'object'
      ? (layoutChildRead as LayoutChildConfig)
      : null;

  const write = (label: string, partial: Partial<LayoutChildConfig>) => {
    if (ids.length === 0) return;
    const graph = requireGraph();
    const apply = () => {
      for (const id of ids) {
        const fresh = graph.getNode(id);
        if (!fresh) continue;
        const current = fresh.components.layoutChild ?? {
          sizingAlongPrimary: 'fixed' as const,
          sizingAlongCross: 'fixed' as const,
          isAbsolute: false,
        };
        updateComponent(id, 'layoutChild', { ...current, ...partial });
      }
    };
    if (ids.length === 1) {
      apply();
      return;
    }
    doc
      .atomic(label, apply)
      .catch((e: unknown) => console.error(`${label} failed:`, e));
  };

  return {
    isInsideAutoLayout,
    parentLayout,
    layoutChild,
    setSizingAlongPrimary: (v: LayoutChildConfig['sizingAlongPrimary']) =>
      write('Edit selection: Layout child sizing', { sizingAlongPrimary: v }),
    setSizingAlongCross: (v: LayoutChildConfig['sizingAlongCross']) =>
      write('Edit selection: Layout child sizing', { sizingAlongCross: v }),
    setIsAbsolute: (v: boolean) =>
      write('Edit selection: Absolute position', { isAbsolute: v }),
  };
}
