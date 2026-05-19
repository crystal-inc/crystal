import { useSceneStore } from '@/features/editor/core/stores/scene';
import { getNodeAutoLayout, type LayoutConfig, type LayoutChildConfig } from '@repo/engine/layout';
import { applyAutoLayout as applyAutoLayoutOp } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout as removeAutoLayoutOp } from '@/features/editor/core/operations/removeAutoLayout';
import type { NodeId } from '@repo/engine/nodes';

export function useAutoLayout(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const layout = useSceneStore((s) => {
    const node = s.getNode(nodeId);
    return node ? getNodeAutoLayout(node) : null;
  });
  const hasAutoLayout = layout != null;

  const getNode = useSceneStore((s) => s.getNode);

  const addAutoLayout = (mode?: LayoutConfig['mode']) =>
    applyAutoLayoutOp({
      nodeIds: [nodeId as NodeId],
      ...(mode ? { config: { mode } } : {}),
    });

  const removeAutoLayout = () =>
    removeAutoLayoutOp({ nodeIds: [nodeId as NodeId] });

  const setLayoutProp = <K extends keyof LayoutConfig>(
    key: K,
    value: LayoutConfig[K],
  ) => {
    if (!layout) return;
    updateComponent(nodeId, 'children', {
      layout: { ...layout, [key]: value },
    });
  };

  /** Patch multiple layout props in a single update — avoids the stale-closure
   *  race of two consecutive `setLayoutProp` calls (each spreading the same
   *  pre-update `layout`). */
  const patchLayout = (partial: Partial<LayoutConfig>) => {
    const fresh = getNode(nodeId)?.components.children?.layout;
    if (!fresh) return;
    updateComponent(nodeId, 'children', { layout: { ...fresh, ...partial } });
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
      if (!layout) return;
      updateComponent(nodeId, 'children', {
        layout: {
          ...layout,
          paddingTop: v,
          paddingRight: v,
          paddingBottom: v,
          paddingLeft: v,
        },
      });
    },
  };
}

export function useLayoutChild(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const parentId = useSceneStore((s) => s.getNode(nodeId)?.parentId ?? null);
  const parentLayout = useSceneStore((s) => {
    if (!parentId) return null;
    const parent = s.getNode(parentId);
    return parent ? getNodeAutoLayout(parent) : null;
  });
  const layoutChild = useSceneStore(
    (s) => s.getNode(nodeId)?.components.layoutChild ?? null,
  );

  const isInsideAutoLayout =
    parentLayout !== null && parentLayout !== undefined;

  const setLayoutChild = (partial: Partial<LayoutChildConfig>) => {
    const current = layoutChild ?? {
      sizingAlongPrimary: 'fixed' as const,
      sizingAlongCross: 'fixed' as const,
      isAbsolute: false,
    };
    updateComponent(nodeId, 'layoutChild', { ...current, ...partial });
  };

  return {
    isInsideAutoLayout,
    parentLayout,
    layoutChild,
    setSizingAlongPrimary: (v: LayoutChildConfig['sizingAlongPrimary']) =>
      setLayoutChild({ sizingAlongPrimary: v }),
    setSizingAlongCross: (v: LayoutChildConfig['sizingAlongCross']) =>
      setLayoutChild({ sizingAlongCross: v }),
    setIsAbsolute: (v: boolean) => setLayoutChild({ isAbsolute: v }),
  };
}
