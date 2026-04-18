import { useSceneStore } from '@/features/editor/core/stores/scene';
import type { LayoutConfig, LayoutChildConfig } from '@repo/engine/layout';

const DEFAULT_LAYOUT: LayoutConfig = {
  mode: 'vertical',
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  gap: 0,
  itemReverseZIndex: false,
  widthSizing: 'hug',
  heightSizing: 'hug',
};

export function useAutoLayout(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const layout = useSceneStore(
    (s) => s.getNode(nodeId)?.components.children?.layout ?? null,
  );
  const hasAutoLayout = layout !== null && layout !== undefined;

  const getNode = useSceneStore((s) => s.getNode);
  const removeComponent = useSceneStore((s) => s.removeComponent);

  const addAutoLayout = (mode?: LayoutConfig['mode']) => {
    updateComponent(nodeId, 'children', {
      layout: mode ? { ...DEFAULT_LAYOUT, mode } : DEFAULT_LAYOUT,
    });
  };

  const removeAutoLayout = () => {
    // Clean up layoutChild on all children before removing layout
    const node = getNode(nodeId);
    if (node?.components.children) {
      for (const childId of node.components.children.childrenIds) {
        const child = getNode(childId);
        if (child?.components.layoutChild) {
          removeComponent(childId, 'layoutChild');
        }
      }
    }
    updateComponent(nodeId, 'children', { layout: null });
  };

  const setLayoutProp = <K extends keyof LayoutConfig>(key: K, value: LayoutConfig[K]) => {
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
    setWidthSizing: (v: NonNullable<LayoutConfig['widthSizing']>) =>
      setLayoutProp('widthSizing', v),
    setHeightSizing: (v: NonNullable<LayoutConfig['heightSizing']>) =>
      setLayoutProp('heightSizing', v),
    patchLayout,
    setUniformPadding: (v: number) => {
      if (!layout) return;
      updateComponent(nodeId, 'children', {
        layout: { ...layout, paddingTop: v, paddingRight: v, paddingBottom: v, paddingLeft: v },
      });
    },
  };
}

export function useLayoutChild(nodeId: string) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const parentId = useSceneStore((s) => s.getNode(nodeId)?.parentId ?? null);
  const parentLayout = useSceneStore((s) => {
    if (!parentId) return null;
    return s.getNode(parentId)?.components.children?.layout ?? null;
  });
  const layoutChild = useSceneStore(
    (s) => s.getNode(nodeId)?.components.layoutChild ?? null,
  );

  const isInsideAutoLayout = parentLayout !== null && parentLayout !== undefined;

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
