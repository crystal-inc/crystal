import { useCallback, useMemo, useRef } from 'react';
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
import { bindingTargetKey } from '@repo/engine/variables';
import { LayoutLiveEditSession } from '@repo/renderer';
import { useMountEffect } from '@repo/shared/react';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import type { NumberEditBinding } from '../inputs/NumberEditBinding';

const layoutState = createStateProvider();
type SourceableLayoutField = 'gap' | 'paddingTop' | 'paddingRight' | 'paddingBottom' | 'paddingLeft';
const SOURCEABLE_LAYOUT_FIELDS = new Set<SourceableLayoutField>([
  'gap',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
]);

function useLayoutLiveEdit(ids: readonly string[]) {
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const current = useRef<LayoutLiveEditSession | null>(null);
  const label = useRef<string>(EDIT_LABEL.autoLayout);

  const cancel = useCallback(() => {
    current.current?.cancel();
    current.current = null;
  }, []);
  const begin = useCallback(() => {
    cancel();
    const localScene = getCurrentLocalScene();
    if (!localScene) return;
    const session = new LayoutLiveEditSession({ state: layoutState, localScene });
    session.begin();
    current.current = session;
  }, [cancel]);
  const updates = useCallback((partial: Partial<LayoutConfig>) => {
    const detachSourceKeys = Object.keys(partial)
      .filter((key): key is SourceableLayoutField =>
        SOURCEABLE_LAYOUT_FIELDS.has(key as SourceableLayoutField),
      )
      .map((field) => bindingTargetKey({ kind: 'layout', field }));
    return idsRef.current.map((id) => ({ id, layout: partial, detachSourceKeys }));
  }, []);
  const write = useCallback((nextLabel: string, partial: Partial<LayoutConfig>) => {
    label.current = nextLabel;
    const active = current.current;
    if (active) {
      active.preview(updates(partial));
      return;
    }
    const localScene = getCurrentLocalScene();
    if (!localScene) return;
    const discrete = new LayoutLiveEditSession({ state: layoutState, localScene });
    discrete.begin();
    discrete.preview(updates(partial));
    void discrete.commit(nextLabel).catch((error: unknown) => {
      console.error('[useAutoLayout] commit failed', error);
    });
  }, [updates]);
  const end = useCallback(() => {
    const active = current.current;
    current.current = null;
    if (!active) return;
    void active.commit(label.current).catch((error: unknown) => {
      console.error('[useAutoLayout] commit failed', error);
    });
  }, []);
  const binding = useCallback((field: keyof LayoutConfig): NumberEditBinding => ({
    begin,
    write: (value) => write(editLabelFor(String(field)), { [field]: value }),
    end,
    cancel,
  }), [begin, cancel, end, write]);

  useMountEffect(() => {
    const unsubscribe = subscribeCurrentLocalScene(cancel);
    return () => {
      unsubscribe();
      cancel();
    };
  });

  return { write, binding };
}

function layoutEq(
  a: LayoutConfig | null | undefined,
  b: LayoutConfig | null | undefined,
): boolean {
  if (a == null || b == null) return a === b;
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
 * Layout edits use a semantic projection: the parent config and every derived
 * child transform preview together, then commit as one workspace action.
 * ADD/REMOVE go through the canonical ops, which already handle the multi-id
 * atomic boundary internally.
 */
export function useAutoLayout(ids: readonly string[]) {
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);
  const liveEdit = useLayoutLiveEdit(ids);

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

  const writeLayout = (label: string, partial: Partial<LayoutConfig>) =>
    liveEdit.write(label, partial);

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
    gapEdit: liveEdit.binding('gap'),
    setPaddingTop: (v: number) => setLayoutProp('paddingTop', v),
    paddingTopEdit: liveEdit.binding('paddingTop'),
    setPaddingRight: (v: number) => setLayoutProp('paddingRight', v),
    paddingRightEdit: liveEdit.binding('paddingRight'),
    setPaddingBottom: (v: number) => setLayoutProp('paddingBottom', v),
    paddingBottomEdit: liveEdit.binding('paddingBottom'),
    setPaddingLeft: (v: number) => setLayoutProp('paddingLeft', v),
    paddingLeftEdit: liveEdit.binding('paddingLeft'),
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
      write(
        EDIT_LABEL.absolutePosition,
        v
          ? { isAbsolute: true, sizingAlongPrimary: 'fixed', sizingAlongCross: 'fixed' }
          : { isAbsolute: false },
      ),
  };
}
