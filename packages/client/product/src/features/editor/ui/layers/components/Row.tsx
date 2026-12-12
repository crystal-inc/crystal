import { OverflowFadeText } from '@repo/ui-kit/layout/OverflowFadeText';
import { isSceneSelectionEditable } from '@/features/editor/core/selection/selectionEditDecision';
import { useWorkspaceCommand } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useWorkspaceSceneContext } from '@/features/editor/core/hooks/useWorkspaceSceneContext';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { nodeSceneTarget, nodeSceneTargets } from '@repo/engine/scene';
import { memo, use, useRef } from 'react';
import { hasMod } from '@repo/shared';
import {
  ChevronDown,
  Component,
  Diamond,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Square,
  Unlock,
  type IconComponent,
  type IconProps,
} from '@repo/ui-kit/icons';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { focusNodes } from '@/features/editor/core/operations/interactive';
import {
  useCanvasPorts,
  useCanvasSelectionStore,
} from '@/features/editor/core/hooks/useCanvasState';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { renameFromSelection } from '@/features/editor/core/operations/interactive/renameFromSelection';
import { renameComponentNode } from '@/features/editor/core/operations/component-nodes/renameComponentNode';
import {
  useLayersContext,
  type LayersContextValue,
} from '../context/LayersContext';
import { LayersRowOrderContext } from '../context/LayersRowOrderContext';
import { layerRowRange } from '../layerRowRange';
import { useImportPlaceholder } from '@/features/editor/core/hooks/useImportPlaceholder';
import {
  MAX_NODE_NAME_LENGTH,
  hasComponent,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  sceneTargetKey,
  type SceneTarget,
  type SceneTargetKey,
} from '@repo/engine/scene';
import { NODE_TYPE_ICONS } from '../../shared/nodeTypeIcons';
import { layerRowIndent } from '../layerRowMetrics';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';
import { PROPERTY_TARGET } from '../../properties/propertyTargets';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';

interface NodeIcon {
  icon: IconComponent;
  props?: Partial<IconProps>;
}

function getNodeIcon(node: BaseNode | undefined): NodeIcon {
  if (!node) return { icon: Square };
  if (hasComponent(node, 'instance')) return { icon: Diamond };
  if (hasComponent(node, 'componentSet')) return { icon: Component };
  if (hasComponent(node, 'componentVariant'))
    return { icon: Diamond, props: { fill: 'currentColor' } };
  return { icon: NODE_TYPE_ICONS[node.type] ?? Square };
}

/** A row action shown on hover or keyboard focus, while its state is the default one. */
const HOVER_REVEALED_ACTION_CLASS =
  'w-0 overflow-hidden opacity-0 pointer-events-none transition-opacity group-hover/layer-row:w-auto group-hover/layer-row:opacity-100 group-hover/layer-row:pointer-events-auto group-focus-visible/layer-row:w-auto group-focus-visible/layer-row:opacity-100 has-[:focus-visible]:w-auto has-[:focus-visible]:opacity-100 has-[:focus-visible]:pointer-events-auto';

/** A frame holding an import's place, until the import arrives. */
const IMPORTING_ICON: NodeIcon = {
  icon: Loader2,
  props: {
    className: 'animate-spin motion-reduce:animate-none',
    role: 'img',
    'aria-label': 'Importing',
  },
};

export interface LayersRowProps {
  target: SceneTarget;
  node: BaseNode;
  depth: number;
  hasChildren: boolean;
  isDropTarget?: boolean;
}

/** Single layer row with selection, hover, collapse toggle, and depth indent. */
export function LayersRow(props: LayersRowProps) {
  const { state, actions } = useLayersContext();
  const key = sceneTargetKey(props.target);
  const renamingNodeId =
    props.target.kind === 'node' && state.renamingNodeId === props.target.nodeId
      ? props.target.nodeId
      : null;
  return (
    <LayersRowContent
      {...props}
      rowKey={key}
      isCollapsed={state.collapsedKeys.has(key)}
      renamingNodeId={renamingNodeId}
      lastInteractedRowId={state.lastInteractedRowId}
      actions={actions}
    />
  );
}

interface LayersRowContentProps extends LayersRowProps {
  rowKey: SceneTargetKey;
  isCollapsed: boolean;
  renamingNodeId: string | null;
  lastInteractedRowId: string | null;
  actions: LayersContextValue['actions'];
}

// Collapse changes in hidden branches leave a mounted row's scalars unchanged.
const LayersRowContent = memo(function LayersRowContent({
  target,
  node,
  depth,
  hasChildren,
  isDropTarget,
  rowKey: key,
  isCollapsed,
  renamingNodeId,
  lastInteractedRowId,
  actions: {
    toggleCollapse,
    setRenamingNodeId,
    setLastInteractedRowId,
    getRangeBase,
    setRangeBase,
  },
}: LayersRowContentProps) {
  const getRowOrder = use(LayersRowOrderContext);
  const ports = useCanvasPorts();
  const session = useOptionalCanvasSession();
  const context = useWorkspaceSceneContext();
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  // Subscribe to this row's own selected state, not to the selection itself.
  // The selection object is rebuilt on every write, so reading it whole would
  // re-render every mounted row on every marquee pointermove: the enclosing
  // `memo` cannot help, because the subscription lives inside it. A boolean
  // compares equal, so a row only re-renders when ITS state actually flips.
  const isSelected = useCanvasSelectionStore((s) =>
    s.selection.targets.has(key),
  );
  // The actions are fixed for the store's lifetime, so subscribing to them
  // would buy nothing and cost a subscriber per row per write: read them at
  // the moment they are used instead.
  const { select, toggleSelect, setHovered } = ports.selection.getState();
  const importing = useImportPlaceholder(
    target.kind === 'node' ? target.nodeId : null,
  );
  const nodeName = node.name;
  const isVisible = node.components.appearance.visible;
  const visibilityAction = isVisible ? 'Hide layer' : 'Show layer';
  const visibilityActionClass = isVisible ? HOVER_REVEALED_ACTION_CLASS : '';
  const isLocked = node.components.appearance.locked;
  const lockAction = isLocked ? 'Unlock layer' : 'Lock layer';
  // A locked layer keeps its padlock: that is the row's state.
  const lockActionClass = isLocked ? '' : HOVER_REVEALED_ACTION_CLASS;
  const nodeId = target.kind === 'node' ? target.nodeId : null;

  /**
   * Snapshot of the multi-selection at the start of a possible dblclick
   * sequence. Captured on `pointerdown` ONLY when the row is currently part
   * of a multi-selection. That's the case we need to preserve through the
   * collapsing single-click so the dblclick that follows can restore it for
   * the multi-rename commit.
   */
  const preClickSelectionRef = useRef<readonly string[] | null>(null);

  const handlePointerDown = () => {
    if (nodeId === null) return;
    const current = eligibleSceneSelectionNodeIds(
      ports.selection.getState().selection,
    );
    if (current && current.size >= 2 && current.has(nodeId)) {
      preClickSelectionRef.current = [...current];
    }
  };

  /**
   * Click semantics of the Layers panel: a plain click selects
   * the row alone, Cmd/Ctrl toggles it in or out of the selection, and Shift
   * selects every visible row from the anchor (the last row clicked without
   * Shift) to this one, on top of what was selected when the anchor was
   * clicked. A later Shift-click replaces that range, so it can grow or shrink.
   */
  const selectRow = (e: {
    shiftKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
  }) => {
    const store = ports.selection.getState();
    if (e.shiftKey) {
      const range =
        lastInteractedRowId !== null && getRowOrder
          ? layerRowRange(getRowOrder(), lastInteractedRowId, target)
          : null;
      if (range) {
        // A selection changed elsewhere since the anchor click (the canvas,
        // undo) no longer holds the anchor: extend what is selected now.
        const anchorKey = sceneTargetKey(nodeSceneTarget(lastInteractedRowId!));
        const base = store.selection.targets.has(anchorKey)
          ? (getRangeBase() ?? [...store.selection.targets.values()])
          : [...store.selection.targets.values()];
        store.setSelection([...base, ...range]);
        return;
      }
    }
    if (hasMod(e) || e.shiftKey) {
      toggleSelect(target);
    } else {
      select(target);
    }
    if (nodeId !== null) setLastInteractedRowId(nodeId);
    setRangeBase([...ports.selection.getState().selection.targets.values()]);
  };

  const handleClick = (e: React.MouseEvent) => {
    // `detail === 2` means this click is the second of a dblclick. The
    // dblclick handler will take over and restore the multi-selection, so
    // we skip the collapsing select() here.
    if (e.detail >= 2) {
      return;
    }
    selectRow(e);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (nodeId === null) return;
    const restore = preClickSelectionRef.current;
    if (restore && restore.length >= 2) {
      ports.selection.getState().setSelection(nodeSceneTargets(restore));
    }
    preClickSelectionRef.current = null;
    if (
      !isSceneSelectionEditable(ports.selection.getState().selection, context)
    )
      return;
    setLastInteractedRowId(nodeId);
    setRenamingNodeId(nodeId);
  };

  return (
    <div
      role='treeitem'
      tabIndex={0}
      aria-label={nodeName}
      data-layer-key={key}
      aria-selected={isSelected}
      aria-level={depth + 1}
      // aria-posinset / aria-setsize: written by the tree, which knows the
      // whole list (`LayersTree`).
      onPointerDown={handlePointerDown}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onMouseEnter={() => setHovered(target)}
      onMouseLeave={() => setHovered(null)}
      // Tree-item disclosure: announce collapsed/expanded state and let the
      // keyboard expand/collapse via Arrow keys (the chevron below is a
      // pointer-only affordance).
      aria-expanded={hasChildren ? !isCollapsed : undefined}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (hasChildren && e.key === 'ArrowRight' && isCollapsed) {
          e.preventDefault();
          toggleCollapse(key);
        } else if (hasChildren && e.key === 'ArrowLeft' && !isCollapsed) {
          e.preventDefault();
          toggleCollapse(key);
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectRow(e);
        }
      }}
      className={`group/layer-row flex items-center justify-between w-full text-left h-7 pr-3 rounded-md cursor-pointer transition-colors text-section-label text-foreground ${
        isDropTarget
          ? 'ring-1 ring-inset ring-foreground bg-primary/8 text-primary'
          : isSelected
            ? ''
            : 'hover:bg-app-control-hover'
      } ${!isVisible ? 'opacity-50' : ''}`}
      style={{
        paddingLeft: layerRowIndent(depth),
        ...(isSelected && !isDropTarget
          ? { background: 'var(--panel-input-bg)' }
          : null),
      }}
    >
      <span className='flex min-w-0 flex-1 items-center gap-1.5'>
        {(() => {
          const { icon: Icon, props: iconProps } = importing
            ? IMPORTING_ICON
            : getNodeIcon(node);
          return (
            <span
              className={`shrink-0 ${isSelected ? '' : 'text-foreground-muted'}`}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (nodeId !== null) focusNodes([nodeId], ports, session);
              }}
            >
              <Icon size={12} {...iconProps} />
            </span>
          );
        })()}
        {renamingNodeId !== null && nodeName != null ? (
          <RenameInput
            name={nodeName}
            nodeId={renamingNodeId}
            onComplete={() => setRenamingNodeId(null)}
          />
        ) : (
          <OverflowFadeText title={nodeName}>{nodeName}</OverflowFadeText>
        )}
      </span>

      <span className='flex shrink-0 items-center'>
        {/* The padlock and the eye are actions, shown on hover or keyboard
            focus. A locked layer keeps its padlock and a hidden layer its
            crossed eye: that is the row's state. */}
        <span
          className={`flex shrink-0 ${lockActionClass}`}
          onPointerDown={(e: React.PointerEvent) => e.stopPropagation()}
          onClick={(e: React.MouseEvent) => e.stopPropagation()}
        >
          <IconButton
            icon={isLocked ? Lock : Unlock}
            variant='compact'
            className='ml-1'
            size={12}
            ariaLabel={`${lockAction} ${nodeName}`}
            tooltip={lockAction}
            onClick={() => {
              void commitEditIntents(
                lockAction,
                [
                  createSetPropertyIntent(
                    target,
                    PROPERTY_TARGET.appearance.locked,
                    !isLocked,
                  ),
                ],
                graph ?? undefined,
                doc,
                context?.captureSelection,
                true,
              );
            }}
          />
        </span>
        <span
          className={`flex shrink-0 ${visibilityActionClass}`}
          onPointerDown={(e: React.PointerEvent) => e.stopPropagation()}
          onClick={(e: React.MouseEvent) => e.stopPropagation()}
        >
          <IconButton
            icon={isVisible ? Eye : EyeOff}
            variant='compact'
            className='ml-1'
            size={12}
            ariaLabel={`${visibilityAction} ${nodeName}`}
            tooltip={visibilityAction}
            onClick={() => {
              void commitEditIntents(
                visibilityAction,
                [
                  createSetPropertyIntent(
                    target,
                    PROPERTY_TARGET.appearance.visible,
                    !isVisible,
                  ),
                ],
                graph ?? undefined,
                doc,
                context?.captureSelection,
                true,
              );
            }}
          />
        </span>
        {/* Disclosure sits on the far edge only when there are children. */}
        {hasChildren ? (
          <span
            className='ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center'
            onPointerDown={(e: React.PointerEvent) => e.stopPropagation()}
            onClick={(e: React.MouseEvent) => {
              e.stopPropagation();
              toggleCollapse(key);
            }}
          >
            <ChevronDown
              size={12}
              className={`transition-transform duration-150 ${isSelected ? '' : 'text-foreground-muted'} ${isCollapsed ? '-rotate-90' : ''}`}
            />
          </span>
        ) : null}
      </span>
    </div>
  );
});

/**
 * Inline rename input. Branches on selection size at commit time:
 *  - 1 selected → updates this node's name.
 *  - 2+ selected → expands the pattern across the full DFS-ordered
 *    selection inside a single `runWorkspaceAction('Rename layers')`.
 */
function RenameInput({
  name,
  nodeId,
  onComplete,
}: {
  name: string;
  nodeId: string;
  onComplete: () => void;
}) {
  const ports = useCanvasPorts();
  const submit = useWorkspaceCommand();
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => {
      const trimmed = next.trim();
      if (trimmed.length === 0) {
        onComplete();
        return;
      }
      const selectedIds = eligibleSceneSelectionNodeIds(
        ports.selection.getState().selection,
      );
      if (!selectedIds) {
        onComplete();
        return;
      }
      const selection = ports.selection.getState().selection;
      if (selectedIds.size >= 2) {
        submit((context) =>
          renameFromSelection(trimmed, context, selection),
        ).catch((err) => console.error('Failed to rename layers', err));
      } else {
        // Single-selection (or somehow zero): rename only this node. We
        // skip the canonical renameSelection op here because it would
        // expand the pattern (`%n` / auto-suffix); single-row rename takes
        // the typed value verbatim. Routes through renameComponentNode so a
        // Variant names are presentation only; stable axes and coordinates do
        // not change when a layer label is edited.
        submit((context) =>
          renameComponentNode({ nodeId, name: trimmed }, context),
        ).catch((err) => console.error('Failed to rename layer', err));
      }
      onComplete();
    },
  });

  return (
    <input
      autoFocus
      aria-label='Layer name'
      maxLength={MAX_NODE_NAME_LENGTH}
      onFocus={(e) => e.currentTarget.select()}
      // Don't propagate the click; otherwise it would re-fire `handleClick` and
      // re-set selection from inside the row.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      {...bindings}
      className='flex-1 min-w-0 bg-transparent border-none outline-none text-section-label text-foreground'
    />
  );
}
