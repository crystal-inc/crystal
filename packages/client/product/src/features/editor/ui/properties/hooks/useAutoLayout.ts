import { useLiveSceneTargets } from '../../../core/hooks/useLiveSceneTargets';
import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useCallback, useMemo, useRef } from 'react';
import { EDIT_LABEL, editLabelFor } from '@/features/editor/core/constants';
import { useSceneNodes } from '@/features/editor/core/hooks/useCanvasSceneNodes';
import { useEditSelection } from './useEditSelection';
import { useNodeReader } from './useNodeReader';
import {
  getNodeAutoLayout,
  isCurrentFlexFlowChild,
  type FlexAlignment,
  type FlexCounterAxisMode,
  type FlexDirection,
  type FlexDistribution,
  type FlexItemLayout,
  type FlexItemSizing,
  type FlexLayout,
  type FlexStacking,
} from '@repo/engine/layout';
import { applyAutoLayout as applyAutoLayoutOpRaw } from '@/features/editor/core/operations/applyAutoLayout';
import { removeAutoLayout as removeAutoLayoutOpRaw } from '@/features/editor/core/operations/removeAutoLayout';
import type { NodeId } from '@repo/engine/nodes';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { sceneTargetKey, type ResolvedSceneTarget } from '@repo/engine/scene';
import type { LayoutLiveEditSession } from '@repo/renderer';
import { createCanvasLayoutEditSession } from '@/features/editor/core/workspace/createCanvasLayoutEditSession';
import { useMountEffect } from '@repo/shared/react';
import { subscribeCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useCanvasRuntime } from '@/features/editor/core/hooks/useCanvasRuntime';
import type { NumberEditBinding } from '../inputs/NumberEditBinding';
import { PROPERTY_TARGET } from '../propertyTargets';
import {
  createAutoLayoutEditIntents,
  type FlexLayoutEdit,
} from '@/features/editor/core/operations/createAutoLayoutEditIntents';
import {
  createLayoutChildBoundEditIntents,
  createLayoutChildSizingEditIntents,
} from '@/features/editor/core/operations/createLayoutChildEditIntents';
import { AUTO_LAYOUT_PROPERTY_TARGETS } from '@/features/editor/core/operations/autoLayoutPropertyTargets';
import { useLayoutEditSelection } from '@/features/editor/core/workspace/useLayoutEditSession';
import { MIXED } from '@/features/editor/core/utils/mixed';
import {
  isCounterAxisLayout,
  reduceAutoLayoutSelection,
  reduceLayoutChildSelection,
  reduceSizeLimitSelection,
} from '@/features/editor/core/operations/autoLayoutSelection';

function useLayoutLiveEdit(targets: readonly ResolvedSceneTarget[]) {
  const readTargets = useLiveSceneTargets(targets);
  const {
    capturePropertyEditState,
    getLocalScene,
    session: canvas,
  } = useCanvasRuntime();
  const targetKey = targets
    .map(({ target }) => sceneTargetKey(target))
    .join('\0');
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
    const session = createCanvasLayoutEditSession({
      session: canvas,
      getLocalScene,
      capturePropertyEditState,
    });
    if (!session) return;
    session.begin();
    current.current = { session, targetKey };
  }, [cancel, targetKey, getLocalScene, capturePropertyEditState, canvas]);
  const intents = useCallback(
    (edit: FlexLayoutEdit) => {
      const localScene = getLocalScene();
      return createAutoLayoutEditIntents(readTargets(), edit, ({ node }) =>
        localScene
          ? localScene
              .getEffectiveChildEntries(node.id)
              .map(({ node: child }) => child)
          : [],
      );
    },
    [readTargets, getLocalScene],
  );
  const write = useCallback(
    (nextLabel: string, edit: FlexLayoutEdit) => {
      label.current = nextLabel;
      const active = current.current;
      if (active?.targetKey === targetKey) {
        active.session.preview(intents(edit));
        return;
      }
      active?.session.cancel();
      current.current = null;
      const discrete = createCanvasLayoutEditSession({
        session: canvas,
        getLocalScene,
        capturePropertyEditState,
      });
      if (!discrete) return;
      discrete.begin();
      discrete.preview(intents(edit));
      void discrete.commit(nextLabel).catch((error: unknown) => {
        console.error('[useAutoLayout] commit failed', error);
      });
    },
    [intents, targetKey, getLocalScene, capturePropertyEditState, canvas],
  );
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
  const binding = useCallback(
    (
      name: string,
      edit: (value: number) => FlexLayoutEdit,
    ): NumberEditBinding => ({
      begin,
      write: (value) => write(editLabelFor(name), edit(value)),
      end,
      cancel,
    }),
    [begin, cancel, end, write],
  );

  useMountEffect(() => {
    const unsubscribe = canvas
      ? canvas.subscribeRenderer(cancel)
      : subscribeCurrentLocalScene(cancel);
    return () => {
      unsubscribe();
      cancel();
    };
  });
  return { write, binding };
}

function layoutEq(a: FlexLayout | null, b: FlexLayout | null): boolean {
  return (
    a === b ||
    (a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b))
  );
}

export function useAutoLayout(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const readTargets = useLiveSceneTargets(targets);
  const applyAutoLayoutOp = useWorkspaceOperation(applyAutoLayoutOpRaw);
  const removeAutoLayoutOp = useWorkspaceOperation(removeAutoLayoutOpRaw);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);
  const liveEdit = useLayoutLiveEdit(targets);
  const counterAxisLiveEdit = useLayoutLiveEdit(
    targets.filter(({ node }) => {
      const current = getNodeAutoLayout(node);
      return current != null && isCounterAxisLayout(current);
    }),
  );
  const readNodeIds = () => {
    const live = readTargets();
    return live.length > 0 && live.every(({ target }) => target.kind === 'node')
      ? live.flatMap(({ target }) =>
          target.kind === 'node' ? [target.nodeId] : [],
        )
      : null;
  };
  const { hasAutoLayout, hasNoAutoLayout, layout } =
    reduceAutoLayoutSelection(nodes);
  const clipContent = read(
    (node) => node.components.children?.clipContent ?? false,
  );
  const write = (label: string, value: FlexLayoutEdit) =>
    liveEdit.write(label, value);

  return {
    hasAutoLayout,
    hasNoAutoLayout,
    layout,
    clipContent,
    setClipContent: (value: boolean) =>
      edit('Clip content', ({ target }) =>
        createSetPropertyIntent(
          target,
          PROPERTY_TARGET.children.clipContent,
          value,
        ),
      ),
    addAutoLayout: (direction?: FlexDirection) => {
      const nodeIds = readNodeIds();
      return nodeIds
        ? applyAutoLayoutOp({
            nodeIds: nodeIds as readonly NodeId[],
            ...(direction ? { config: { direction } } : {}),
          })
        : undefined;
    },
    removeAutoLayout: () => {
      const nodeIds = readNodeIds();
      return nodeIds
        ? removeAutoLayoutOp({ nodeIds: nodeIds as readonly NodeId[] })
        : undefined;
    },
    setDirection: (direction: FlexDirection) =>
      write(editLabelFor('direction'), { direction }),
    setAlignment: (horizontal: FlexAlignment, vertical: FlexAlignment) =>
      write(EDIT_LABEL.autoLayout, { alignment: { horizontal, vertical } }),
    setDistribution: (mode: FlexDistribution) =>
      write(editLabelFor('distribution'), { distribution: { mode } }),
    setGap: (gap: number) =>
      write(editLabelFor('gap'), { distribution: { gap } }),
    gapEdit: liveEdit.binding('gap', (gap) => ({ distribution: { gap } })),
    counterAxisGapEdit: counterAxisLiveEdit.binding(
      'counterAxisSpacing',
      (gap) => ({ counterAxis: { gap } }),
    ),
    setWrap: (wrap: boolean) => write(editLabelFor('wrap'), { wrap }),
    setCounterAxisSpacing: (gap: number | undefined) =>
      counterAxisLiveEdit.write(editLabelFor('counterAxisSpacing'), {
        counterAxis: { gap },
      }),
    setCounterAxisMode: (mode: FlexCounterAxisMode) =>
      counterAxisLiveEdit.write(editLabelFor('counterAxisMode'), {
        counterAxis: { mode },
      }),
    setStrokesIncludedInLayout: (included: boolean) =>
      write(editLabelFor('strokesIncludedInLayout'), {
        strokesIncludedInLayout: included,
      }),
    setStacking: (stacking: FlexStacking) =>
      write(editLabelFor('stacking'), { stacking }),
    setPaddingTop: (top: number) =>
      write(editLabelFor('paddingTop'), { padding: { top } }),
    paddingHorizontalEdit: liveEdit.binding('padding', (value) => ({
      padding: { left: value, right: value },
    })),
    paddingVerticalEdit: liveEdit.binding('padding', (value) => ({
      padding: { top: value, bottom: value },
    })),
    paddingTopEdit: liveEdit.binding('paddingTop', (top) => ({
      padding: { top },
    })),
    setPaddingRight: (right: number) =>
      write(editLabelFor('paddingRight'), { padding: { right } }),
    paddingRightEdit: liveEdit.binding('paddingRight', (right) => ({
      padding: { right },
    })),
    setPaddingBottom: (bottom: number) =>
      write(editLabelFor('paddingBottom'), { padding: { bottom } }),
    paddingBottomEdit: liveEdit.binding('paddingBottom', (bottom) => ({
      padding: { bottom },
    })),
    setPaddingLeft: (left: number) =>
      write(editLabelFor('paddingLeft'), { padding: { left } }),
    paddingLeftEdit: liveEdit.binding('paddingLeft', (left) => ({
      padding: { left },
    })),
    setWidthSizing: (horizontal: FlexLayout['sizing']['horizontal']) =>
      write(editLabelFor('widthSizing'), { sizing: { horizontal } }),
    setHeightSizing: (vertical: FlexLayout['sizing']['vertical']) =>
      write(editLabelFor('heightSizing'), { sizing: { vertical } }),
    setUniformPadding: (value: number) =>
      write(EDIT_LABEL.padding, {
        padding: { top: value, right: value, bottom: value, left: value },
      }),
    patchPadding: (padding: Partial<FlexLayout['padding']>) =>
      write(EDIT_LABEL.padding, { padding }),
  };
}

export function useLayoutChild(targets: readonly ResolvedSceneTarget[]) {
  const { getLocalScene } = useCanvasRuntime();
  const editLayout = useLayoutEditSelection(targets);
  const nodes = targets.map(({ node }) => node);
  const read = useNodeReader(nodes);
  const parentIds = useMemo(
    () =>
      Array.from(
        new Set(
          nodes
            .map((node) => node.parentId)
            .filter((id): id is string => id !== null),
        ),
      ),
    [nodes],
  );
  const parents = useSceneNodes(parentIds, 'except-position');
  const parentById = useMemo(
    () => new Map(parents.map((parent) => [parent.id, parent])),
    [parents],
  );
  const parentLayoutRead = read<FlexLayout | null>((node) => {
    if (!node.parentId) return null;
    const parent = parentById.get(node.parentId);
    return parent ? getNodeAutoLayout(parent) : null;
  }, layoutEq);
  const layoutChildRead = read<FlexItemLayout | null>(
    (node) => node.components.layoutChild ?? null,
  );
  const parentLayouts = nodes.map((node) => {
    const parent = node.parentId ? parentById.get(node.parentId) : null;
    return parent ? getNodeAutoLayout(parent) : null;
  });
  const isInsideAutoLayout =
    parentLayouts.length > 0 && parentLayouts.every(Boolean);
  const parentLayout =
    isInsideAutoLayout && parentLayoutRead !== MIXED ? parentLayoutRead : null;
  const layoutChild =
    layoutChildRead && typeof layoutChildRead === 'object'
      ? layoutChildRead
      : null;
  const childSelection = reduceLayoutChildSelection(nodes, parentLayouts);

  /** One child's sizing write plus the parent Hug it may have to fix. */
  const sizingIntentsFor = (
    { target, node }: ResolvedSceneTarget,
    axis: 'horizontal' | 'vertical',
    value: FlexItemSizing,
  ) => {
    const localScene = getLocalScene();
    const parent = node.parentId
      ? (localScene?.getEffectiveNode(node.parentId) ??
        parentById.get(node.parentId) ??
        null)
      : null;
    const resolvedParentLayout = parent ? getNodeAutoLayout(parent) : null;
    if (!parent || !resolvedParentLayout) return undefined;
    const flowChildren =
      localScene
        ?.getEffectiveChildEntries(parent.id)
        .map(({ node: child }) => child)
        .filter(isCurrentFlexFlowChild) ?? [];
    return createLayoutChildSizingEditIntents({
      target,
      node,
      axis,
      value,
      parent,
      parentLayout: resolvedParentLayout,
      flowChildren,
    });
  };
  const writePhysicalSizing = (
    axis: 'horizontal' | 'vertical',
    value: FlexItemSizing,
  ) =>
    editLayout(EDIT_LABEL.layoutChildSizing, (resolved) =>
      sizingIntentsFor(resolved, axis, value),
    );

  const writeBound = (
    axis: 'horizontal' | 'vertical',
    bound: 'min' | 'max',
    value: number | undefined,
  ) =>
    editLayout(EDIT_LABEL.layoutChildSizeLimit, ({ target, node }) =>
      createLayoutChildBoundEditIntents(target, node, axis, bound, value),
    );

  return {
    isInsideAutoLayout,
    parentLayout,
    layoutChild,
    values: childSelection.values,
    widthFillUnavailable: childSelection.widthFillUnavailable,
    heightFillUnavailable: childSelection.heightFillUnavailable,
    sizingIntentsFor,
    setWidthSizing: (value: FlexItemSizing) =>
      writePhysicalSizing('horizontal', value),
    setHeightSizing: (value: FlexItemSizing) =>
      writePhysicalSizing('vertical', value),
    setMinWidth: (value: number | undefined) =>
      writeBound('horizontal', 'min', value),
    setMaxWidth: (value: number | undefined) =>
      writeBound('horizontal', 'max', value),
    setMinHeight: (value: number | undefined) =>
      writeBound('vertical', 'min', value),
    setMaxHeight: (value: number | undefined) =>
      writeBound('vertical', 'max', value),
    /** Min/max clamps of the selected nodes themselves, wherever they sit —
     *  an auto layout frame clamps its own size even outside a layout. */
    sizeLimits: reduceSizeLimitSelection(nodes),
    setSizeLimit: writeBound,
    setIsAbsolute: (absolute: boolean) =>
      editLayout(EDIT_LABEL.absolutePosition, ({ target, node }) => {
        const item = node.components.layoutChild;
        const participation = absolute ? 'absolute' : 'flow';
        const participationIntent = createSetPropertyIntent(
          target,
          AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.participation,
          participation,
        );
        if (!absolute || !item) return participationIntent;
        return [
          participationIntent,
          createSetPropertyIntent(
            target,
            AUTO_LAYOUT_PROPERTY_TARGETS.layoutChild.sizing,
            { horizontal: 'fixed', vertical: 'fixed' },
          ),
        ];
      }),
  };
}
