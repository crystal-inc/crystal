import { useCallback, useMemo, useRef } from 'react';
import { EDIT_LABEL, editLabelFor } from '@/features/editor/core/constants';
import {
  useSceneNodes,
} from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { getNodeAutoLayout, type LayoutConfig, type LayoutChildConfig } from '@repo/engine/layout';
import { applyAutoLayout as applyAutoLayoutOp } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout as removeAutoLayoutOp } from '@/features/editor/core/operations/removeAutoLayout';
import type { NodeId } from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  type EditIntent,
  type LayoutEditIntent,
} from '@repo/engine/operations';
import type {
  PropertyTarget,
  PropertyValue,
} from '@repo/engine/nodes';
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

function isSourceableLayoutField(
  field: keyof LayoutConfig,
): field is SourceableLayoutField {
  return SOURCEABLE_LAYOUT_FIELDS.has(field as SourceableLayoutField);
}

const LAYOUT_PROPERTIES = {
  mode: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'mode'],
  },
  primaryAxisAlign: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'primaryAxisAlign'],
  },
  crossAxisAlign: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'crossAxisAlign'],
  },
  paddingTop: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'paddingTop'],
  },
  paddingRight: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'paddingRight'],
  },
  paddingBottom: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'paddingBottom'],
  },
  paddingLeft: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'paddingLeft'],
  },
  gap: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'gap'],
  },
  itemReverseZIndex: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'itemReverseZIndex'],
  },
  widthSizing: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'widthSizing'],
  },
  heightSizing: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'heightSizing'],
  },
  wrap: {
    kind: 'component-field',
    component: 'children',
    path: ['layout', 'wrap'],
  },
} as const satisfies Record<keyof LayoutConfig, PropertyTarget>;

function layoutIntent<Key extends keyof LayoutConfig>(
  nodeId: string,
  key: Key,
  value: PropertyValue<(typeof LAYOUT_PROPERTIES)[Key]>,
): LayoutEditIntent {
  return createSetPropertyIntent(
    { kind: 'node', nodeId },
    LAYOUT_PROPERTIES[key],
    value,
  );
}

function useLayoutLiveEdit(ids: readonly string[]) {
  const targetKey = ids.join('\0');
  const current = useRef<{
    readonly session: LayoutLiveEditSession;
    readonly targetKey: string;
  } | null>(null);
  const label = useRef<string>(EDIT_LABEL.autoLayout);

  const cancel = useCallback(() => {
    current.current?.session.cancel();
    current.current = null;
  }, []);
  const begin = useCallback(() => {
    cancel();
    const localScene = getCurrentLocalScene();
    if (!localScene) return;
    const session = new LayoutLiveEditSession({ state: layoutState, localScene });
    session.begin();
    current.current = { session, targetKey };
  }, [cancel, targetKey]);
  const intents = useCallback((partial: Partial<LayoutConfig>) => {
    const batch: LayoutEditIntent[] = [];
    for (const id of ids) {
      for (const key of Object.keys(partial) as (keyof LayoutConfig)[]) {
        const rawValue = partial[key];
        if (rawValue === undefined && key !== 'wrap') {
          throw new Error(`Layout property '${key}' cannot be absent`);
        }
        const value = rawValue as PropertyValue<
          (typeof LAYOUT_PROPERTIES)[typeof key]
        >;
        batch.push(layoutIntent(id, key, value));
        if (isSourceableLayoutField(key)) {
          batch.push({
            kind: 'clear-binding',
            target: { kind: 'node', nodeId: id },
            binding: { kind: 'layout', field: key },
          });
        }
      }
    }
    return batch;
  }, [ids]);
  const write = useCallback((nextLabel: string, partial: Partial<LayoutConfig>) => {
    label.current = nextLabel;
    const active = current.current;
    if (active?.targetKey === targetKey) {
      active.session.preview(intents(partial));
      return;
    }
    active?.session.cancel();
    current.current = null;
    const localScene = getCurrentLocalScene();
    if (!localScene) return;
    const discrete = new LayoutLiveEditSession({ state: layoutState, localScene });
    discrete.begin();
    discrete.preview(intents(partial));
    void discrete.commit(nextLabel).catch((error: unknown) => {
      console.error('[useAutoLayout] commit failed', error);
    });
  }, [intents, targetKey]);
  const end = useCallback(() => {
    const active = current.current;
    current.current = null;
    if (!active) return;
    if (active.targetKey !== targetKey) {
      active.session.cancel();
      return;
    }
    void active.session.commit(label.current).catch((error: unknown) => {
      console.error('[useAutoLayout] commit failed', error);
    });
  }, [targetKey]);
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
  const edit = useEditSelection(ids);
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

  const write = <Key extends keyof LayoutChildConfig>(
    label: string,
    key: Key,
    value: PropertyValue<(typeof LAYOUT_CHILD_PROPERTIES)[Key]>,
  ) =>
    edit(label, (id) => layoutChildIntent(id, key, value));

  return {
    isInsideAutoLayout,
    parentLayout,
    layoutChild,
    setSizingAlongPrimary: (v: LayoutChildConfig['sizingAlongPrimary']) =>
      write(EDIT_LABEL.layoutChildSizing, 'sizingAlongPrimary', v),
    setSizingAlongCross: (v: LayoutChildConfig['sizingAlongCross']) =>
      write(EDIT_LABEL.layoutChildSizing, 'sizingAlongCross', v),
    setPrimaryGrow: (v: number) =>
      write(EDIT_LABEL.layoutChildGrow, 'primaryGrow', v),
    setMinWidth: (v: number | undefined) =>
      write(EDIT_LABEL.layoutChildSizeLimit, 'minWidth', v),
    setMaxWidth: (v: number | undefined) =>
      write(EDIT_LABEL.layoutChildSizeLimit, 'maxWidth', v),
    setMinHeight: (v: number | undefined) =>
      write(EDIT_LABEL.layoutChildSizeLimit, 'minHeight', v),
    setMaxHeight: (v: number | undefined) =>
      write(EDIT_LABEL.layoutChildSizeLimit, 'maxHeight', v),
    setIsAbsolute: (v: boolean) =>
      edit(EDIT_LABEL.absolutePosition, (id) =>
        v
          ? [
              layoutChildIntent(id, 'isAbsolute', true),
              layoutChildIntent(id, 'sizingAlongPrimary', 'fixed'),
              layoutChildIntent(id, 'sizingAlongCross', 'fixed'),
            ]
          : layoutChildIntent(id, 'isAbsolute', false),
      ),
  };
}

const LAYOUT_CHILD_PROPERTIES = {
  sizingAlongPrimary: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['sizingAlongPrimary'],
  },
  sizingAlongCross: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['sizingAlongCross'],
  },
  isAbsolute: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['isAbsolute'],
  },
  primaryGrow: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['primaryGrow'],
  },
  alignSelf: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['alignSelf'],
  },
  minWidth: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['minWidth'],
  },
  maxWidth: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['maxWidth'],
  },
  minHeight: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['minHeight'],
  },
  maxHeight: {
    kind: 'component-field',
    component: 'layoutChild',
    path: ['maxHeight'],
  },
} as const satisfies Record<keyof LayoutChildConfig, PropertyTarget>;

function layoutChildIntent<Key extends keyof LayoutChildConfig>(
  nodeId: string,
  key: Key,
  value: PropertyValue<(typeof LAYOUT_CHILD_PROPERTIES)[Key]>,
): EditIntent {
  return createSetPropertyIntent(
    { kind: 'node', nodeId },
    LAYOUT_CHILD_PROPERTIES[key],
    value,
  );
}
