import { useMemo, type ReactNode } from 'react';
import { rgbaToCss, cssToRgba } from '@repo/paint';
import {
  compatibleTargetsForVariable,
  hasSource,
  type BindingTarget,
  type Variable,
  type VariableType,
} from '@repo/engine/variables';
import { isNumericPropertySourceTarget } from '@repo/engine/tokens';
import { setPropertySource } from '@repo/workspace';
import { ContextMenu } from '@repo/ui-kit/overlays';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useSelectedIds } from '@/features/editor/core/hooks';
import {
  applyVariable as applyVariableOp,
  canApplyVariable,
} from '@/features/editor/core/operations/values';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { useApplyVariable } from '../hooks';
import { useResolvedValue } from '@/features/editor/core/values/hooks';
import { variableValueToSourceText } from '@/features/editor/core/values/resolve/format';
import { getLeafName } from '../domain/pathUtils';
import { ValuePreview } from '@/features/editor/ui/values/ValuePreview';
import { buildApplyMenu, type ApplyMenuNode } from './buildApplyMenu';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { findScenePage } from '@/features/editor/core/engine/scenePage';

interface VariableRowProps {
  path: string;
  variable: Variable;
  /** Carries the originating click event (when available) so the caller can
   *  anchor the edit modal at the row's screen rect. The context-menu "Edit"
   *  path fires it with no event — the caller falls back to a centered modal. */
  onEdit?: (e?: React.MouseEvent) => void;
  onDelete?: (path: string) => void;
  /** Optional left-click handler — fired only when there's no canvas
   *  selection (selection mode click-to-apply takes precedence). The Picker
   *  uses this for "select to apply"; the Manager omits it because the row
   *  no longer opens the edit modal on click — Edit is in the context menu. */
  onClick?: () => void;
  icon?: ReactNode;
  /** 'chip' = compact pill (for grid), 'row' = full-width row with value preview (for lists). Default: 'chip'. */
  variant?: 'chip' | 'row';
  /** When true, wraps the row in a ContextMenu exposing apply / edit / delete. */
  withContextMenu?: boolean;
  /** Pixel left padding for the `row` variant — used by tree rendering to
   *  express nesting depth. Ignored for `chip`. */
  paddingLeft?: number;
}

/** Builds the row's tooltip text + unresolved flag from the shared resolver. */
function useRowTooltip(
  path: string,
  variable: Variable,
): { tooltip: string; unresolved: boolean } {
  const resolved = useResolvedValue(variable.value);
  return useMemo(() => {
    const stored = variableValueToSourceText(variable.value);
    const lines = [path];
    if (stored && stored !== path) {
      lines.push(`Value: ${stored}`);
    }
    if (resolved) {
      lines.push(
        resolved.error ? 'Resolved: unresolved' : `Resolved: ${resolved.text}`,
      );
    }
    return { tooltip: lines.join('\n'), unresolved: resolved?.error ?? false };
  }, [path, variable, resolved]);
}

/** Recursively render a single ApplyMenuNode to ContextMenu primitives. */
function renderMenuNode(
  node: ApplyMenuNode,
  applyFanout: (legs: BindingTarget[]) => void,
  applyVariable: ReturnType<typeof useApplyVariable>,
  variable: { name: string; type: VariableType },
  keyPrefix: string,
): ReactNode {
  const key = `${keyPrefix}/${node.label}`;
  if (node.kind === 'sub') {
    return (
      <ContextMenu.Sub key={key}>
        <ContextMenu.SubTrigger>{node.label}</ContextMenu.SubTrigger>
        <ContextMenu.SubContent>
          {node.children.map((c) =>
            renderMenuNode(c, applyFanout, applyVariable, variable, key),
          )}
        </ContextMenu.SubContent>
      </ContextMenu.Sub>
    );
  }
  return (
    <ContextMenu.Item
      key={key}
      onSelect={() => {
        if (node.fanout) {
          applyFanout(node.fanout);
        } else if (node.target) {
          const target = node.target;
          applyVariable(variable, { target: () => target });
        }
      }}
    >
      Apply to {node.label}
    </ContextMenu.Item>
  );
}

export function VariableRow({
  path,
  variable,
  onClick,
  icon,
  variant = 'chip',
  withContextMenu = false,
  onEdit,
  onDelete,
  paddingLeft,
}: VariableRowProps) {
  const leafName = getLeafName(path);
  const { tooltip, unresolved } = useRowTooltip(path, variable);

  // Click-to-apply: when the user has a canvas selection, clicking the row
  // applies this variable to the selection via the best-match binding target.
  // With no selection, falls back to the provided `onClick` (typically opens
  // edit form).
  const selectedIds = useSelectedIds();
  const applyVariable = useApplyVariable();
  const doc = useWorkspaceDoc();
  const activePageId = useActivePageStore((state) => state.activePageId);
  // Inline fanout for "All paddings", "Horizontal", "Sizing All" etc. — apply
  // a variable to several explicit targets in ONE labeled transaction. Each
  // target is checked for compatibility per node; incompatible legs are
  // silently skipped, the rest still apply. No toggle semantics — fanout
  // always applies, never unbinds.
  const applyVariableFanout = (
    v: { name: string; type: VariableType },
    targets: BindingTarget[],
  ) => {
    if (selectedIds.size === 0 || targets.length === 0) return;
    const ids = Array.from(selectedIds);
    const graph = requireGraph();
    if (!graph) return;
    const pageId = activePageId ?? findScenePage(doc, graph)?.id;
    runWorkspaceAction(doc, `Apply ${v.name} (multi)`, (mutation) => {
      for (const target of targets) {
        for (const nodeId of ids) {
          if (!graph.getNode(nodeId)) continue;
          if (canApplyVariable(nodeId, v, { target })) {
            if (isNumericPropertySourceTarget(target) && pageId) {
              setPropertySource(doc, mutation, {
                pageId,
                sceneTarget: { kind: 'node', nodeId },
                bindingTarget: target,
                authoredSource: `{${v.name}}`,
              });
            } else {
              applyVariableOp(
                nodeId,
                v,
                { variableStore: doc.variableStore },
                { target },
              );
            }
          }
        }
      }
    }).catch((e) => console.error(`Apply ${v.name} (multi) failed:`, e));
  };
  const handleClick = () => {
    if (selectedIds.size > 0) {
      applyVariable({ name: path, type: variable.type });
    } else if (onClick) {
      onClick();
    }
  };

  // "Apply to ..." menu — every applicable target on the first selected
  // node is offered explicitly, even when there's only one. Right-click
  // intent is "pick a slot", so listing the single option is still useful
  // confirmation. Uses the first selected node as the reference; applying
  // still iterates the whole selection via `useApplyVariable`.
  const nodeVersion = useSceneStore((s) => s.version);
  const applyTargets = useMemo<BindingTarget[]>(() => {
    if (selectedIds.size === 0) return [];
    const graph = requireGraph();
    const firstId = selectedIds.values().next().value;
    if (!firstId) return [];
    const node = graph.getNode(firstId);
    if (!node) return [];
    return compatibleTargetsForVariable(node, variable.type);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, variable.type, nodeVersion]);

  const applyMenu = useMemo(
    () => buildApplyMenu(variable.type, applyTargets),
    [variable.type, applyTargets],
  );

  const button = (() => {
    if (variant === 'row') {
      return (
        <button
          type='button'
          title={tooltip}
          style={paddingLeft !== undefined ? { paddingLeft } : undefined}
          className={`flex items-center justify-between w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] transition-colors ${
            unresolved ? 'border-l-2 border-red-400/60' : ''
          }`}
          onClick={handleClick}
        >
          <span className='flex items-center gap-1.5 text-label text-[var(--foreground)] truncate mr-2'>
            {icon}
            {leafName}
            {unresolved && (
              <span className='w-1.5 h-1.5 rounded-full bg-red-400 shrink-0' />
            )}
          </span>
          <span className='flex items-center gap-1.5'>
            <ValuePreview variable={variable} />
          </span>
        </button>
      );
    }

    // Color pills render as compact round swatches (no name visible) — name
    // is shown on hover via the title attribute + in the tooltip.
    const colorLiteralRgba =
      variable.type === 'color' &&
      hasSource(variable.value) &&
      variable.value.source
        ? cssToRgba(variable.value.source)
        : null;
    if (colorLiteralRgba) {
      return (
        <button
          type='button'
          title={`${leafName}\n${tooltip}`}
          className={`relative w-6 h-6 rounded-full border hover:ring-2 hover:ring-[var(--foreground-muted)] transition-all shrink-0 ${
            unresolved ? 'border-red-400/60' : 'border-[var(--panel-separator)]'
          }`}
          style={{ backgroundColor: rgbaToCss(colorLiteralRgba) }}
          onClick={handleClick}
        >
          {unresolved && (
            <span className='absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-red-400' />
          )}
        </button>
      );
    }

    return (
      <button
        type='button'
        title={tooltip}
        className={`relative px-2.5 py-1 rounded-md text-label font-medium text-[var(--foreground)] bg-[var(--panel-input-bg)] hover:bg-[var(--surface-hover)] transition-colors truncate max-w-[140px] flex items-center gap-1 ${
          unresolved ? 'border-l-2 border-red-400/60 pl-2' : ''
        }`}
        onClick={handleClick}
      >
        {icon}
        {leafName}
        {unresolved && (
          <span className='absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-red-400' />
        )}
      </button>
    );
  })();

  if (!withContextMenu) return button;

  return (
    <ContextMenu>
      <ContextMenu.Trigger>{button}</ContextMenu.Trigger>
      <ContextMenu.Content>
        {applyMenu.length > 0 && (
          <>
            {applyMenu.map((n) =>
              renderMenuNode(
                n,
                (legs) =>
                  applyVariableFanout(
                    { name: path, type: variable.type },
                    legs,
                  ),
                applyVariable,
                { name: path, type: variable.type },
                'apply',
              ),
            )}
            <ContextMenu.Separator />
          </>
        )}
        {onEdit && (
          <ContextMenu.Item onSelect={() => onEdit()}>
            Edit&hellip;
          </ContextMenu.Item>
        )}
        {onDelete && (
          <>
            {onEdit && <ContextMenu.Separator />}
            <ContextMenu.Item onSelect={() => onDelete(path)} destructive>
              Delete variable
            </ContextMenu.Item>
          </>
        )}
      </ContextMenu.Content>
    </ContextMenu>
  );
}
