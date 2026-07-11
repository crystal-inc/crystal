import { useMemo } from 'react';
import { EDIT_LABEL, editLabelFor } from '@/features/editor/core/constants';
import {
  useSceneStore,
  useSceneNodes,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { getNodeAutoLayout, type LayoutConfig, type LayoutChildConfig } from '@repo/engine/layout';
import { applyAutoLayout as applyAutoLayoutOp } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout as removeAutoLayoutOp } from '@/features/editor/core/operations/removeAutoLayout';
import type { NodeId } from '@repo/engine/nodes';

function layoutEq(a: LayoutConfig | null, b: LayoutConfig | null): boolean {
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
}

/**
 * Reactive auto-layout bindings for a selection.
 *
 * `layout` is read via `useNodeReader` — when every selected node carries the
 * same `LayoutConfig` shape, the caller sees one config; otherwise `MIXED`.
 * Writes that touch the layout config fan out to all ids via
 * `useImperativeEdit`. ADD/REMOVE go through the canonical ops, which already
 * handle the multi-id atomic boundary internally.
 */
export function useAutoLayout(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useImperativeEdit(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const layoutRead = read<LayoutConfig | null>(
    (n) => getNodeAutoLayout(n) ?? null,
    layoutEq,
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

  // TODO(live-gesture): the gap / padding fields (`setGap`, `setPadding*`,
  // `setUniformPadding`) are draggable scrubs, but they STAY on the discrete
  // `useImperativeEdit` path (one atomic per frame) instead of migrating to the
  // `useEditSelection` LocalScene-preview path like corner-radius / image did.
  // Reason — mechanism gap, not an oversight: a layout change reflows the frame's
  // CHILDREN, and that reflow is computed by the renderer's `AutoLayoutSystem`
  // reading the COMMITTED graph each frame. A LocalScene `children.layout`
  // override is invisible to that system, so a preview would show the new gap on
  // the parent but the children wouldn't move — a broken half-preview. Migrating
  // requires `AutoLayoutSystem` to resolve against the effective (LocalScene-
  // merged) view during a gesture; out of scope until then.
  const writeLayout = (label: string, partial: Partial<LayoutConfig>) =>
    edit(label, (id) => {
      const fresh = requireGraph().getNode(id)?.components.children?.layout;
      if (!fresh) return;
      updateComponent(id, 'children', { layout: { ...fresh, ...partial } });
    });

  const setLayoutProp = <K extends keyof LayoutConfig>(
    key: K,
    value: LayoutConfig[K],
  ) => {
    writeLayout(editLabelFor(String(key)), { [key]: value } as Partial<LayoutConfig>);
  };

  /** Patch multiple layout props in a single update — avoids the stale-closure
   *  race of two consecutive `setLayoutProp` calls (each spreading the same
   *  pre-update `layout`). */
  const patchLayout = (partial: Partial<LayoutConfig>) => {
    writeLayout(EDIT_LABEL.autoLayout, partial);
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
      writeLayout(EDIT_LABEL.padding, {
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
  const edit = useImperativeEdit(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  // Subscribe to parent nodes too, so a parent's auto-layout config change
  // (e.g. toggling auto-layout on the parent) reactively re-derives the
  // child's `isInsideAutoLayout` without requiring a re-selection.
  const parentIds = useMemo(
    () =>
      Array.from(
        new Set(
          nodes
            .map((n) => n.parentId)
            .filter((p): p is string => p !== null),
        ),
      ),
    [nodes],
  );
  const parents = useSceneNodes(parentIds);
  const parentById = useMemo(
    () => new Map(parents.map((p) => [p.id, p])),
    [parents],
  );

  const parentLayoutRead = read<LayoutConfig | null>(
    (n) => {
      if (!n.parentId) return null;
      const parent = parentById.get(n.parentId);
      return parent ? getNodeAutoLayout(parent) ?? null : null;
    },
    layoutEq,
  );
  const layoutChildRead = read<LayoutChildConfig | null>(
    (n) => n.components.layoutChild ?? null,
  );

  const isInsideAutoLayout =
    typeof parentLayoutRead === 'object' && parentLayoutRead !== null;
  const parentLayout: LayoutConfig | null = isInsideAutoLayout
    ? (parentLayoutRead as LayoutConfig)
    : null;
  const layoutChild: LayoutChildConfig | null =
    layoutChildRead && typeof layoutChildRead === 'object'
      ? (layoutChildRead as LayoutChildConfig)
      : null;

  const write = (label: string, partial: Partial<LayoutChildConfig>) =>
    edit(label, (id) => {
      const fresh = requireGraph().getNode(id);
      if (!fresh) return;
      const current = fresh.components.layoutChild ?? {
        sizingAlongPrimary: 'fixed' as const,
        sizingAlongCross: 'fixed' as const,
        isAbsolute: false,
      };
      updateComponent(id, 'layoutChild', { ...current, ...partial });
    });

  /** Set (number) or clear (`undefined`) a per-child min/max clamp. Clearing
   *  DELETES the key so the engine reads it as "no clamp" — a spread of
   *  `{ key: undefined }` would leave the key present, so build the next config
   *  with an explicit delete. */
  const writeSizeLimit = (
    key: 'minWidth' | 'maxWidth' | 'minHeight' | 'maxHeight',
    v: number | undefined,
  ) =>
    edit(EDIT_LABEL.layoutChildSizeLimit, (id) => {
      const fresh = requireGraph().getNode(id);
      if (!fresh) return;
      const current: LayoutChildConfig = fresh.components.layoutChild ?? {
        sizingAlongPrimary: 'fixed',
        sizingAlongCross: 'fixed',
        isAbsolute: false,
      };
      const next: LayoutChildConfig = { ...current };
      if (v === undefined) delete next[key];
      else next[key] = v;
      updateComponent(id, 'layoutChild', next);
    });

  return {
    isInsideAutoLayout,
    parentLayout,
    layoutChild,
    setSizingAlongPrimary: (v: LayoutChildConfig['sizingAlongPrimary']) =>
      write(EDIT_LABEL.layoutChildSizing, { sizingAlongPrimary: v }),
    setSizingAlongCross: (v: LayoutChildConfig['sizingAlongCross']) =>
      write(EDIT_LABEL.layoutChildSizing, { sizingAlongCross: v }),
    setPrimaryGrow: (v: number) =>
      write(EDIT_LABEL.layoutChildGrow, { primaryGrow: v }),
    setMinWidth: (v: number | undefined) => writeSizeLimit('minWidth', v),
    setMaxWidth: (v: number | undefined) => writeSizeLimit('maxWidth', v),
    setMinHeight: (v: number | undefined) => writeSizeLimit('minHeight', v),
    setMaxHeight: (v: number | undefined) => writeSizeLimit('maxHeight', v),
    setIsAbsolute: (v: boolean) =>
      write(EDIT_LABEL.absolutePosition, { isAbsolute: v }),
  };
}
