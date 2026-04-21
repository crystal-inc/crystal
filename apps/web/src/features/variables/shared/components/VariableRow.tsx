import { useMemo, type ReactNode } from 'react';
import { rgbaToCss, isRGBA } from '@repo/paint';
import {
  bindingTargetKey,
  compatibleTargetsForVariable,
  type BindingTarget,
  type Variable,
  type UsageInfo,
} from '@repo/engine/variables';
import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useWorkspaceStore } from '@/features/editor/core/stores/workspace';
import { useSelectedIds } from '@/features/editor/core/hooks';
import { useVariableVersion } from '../hooks/useVariables';
import { useIsRefBroken } from '../hooks/useIsRefBroken';
import { useUsageCount } from '../hooks/useUsageCount';
import { useApplyVariable } from '../hooks/useApplyVariable';
import { typedValueToText } from '../domain/format';
import { tryResolveToDisplay } from '../domain/resolve';
import { ValuePreview } from './ValuePreview';

export interface VariableRowContextMenuHandlers {
  onRename?: (path: string) => void;
  onDelete?: (path: string) => void;
  onRenameGroup?: (prefix: string) => void;
  onDuplicateGroup?: (prefix: string) => void;
  onDeleteGroup?: (prefix: string) => void;
}

interface VariableRowProps extends VariableRowContextMenuHandlers {
  path: string;
  variable: Variable;
  onClick: () => void;
  icon?: ReactNode;
  /** 'chip' = compact pill (for grid), 'row' = full-width row with value preview (for lists). Default: 'chip'. */
  variant?: 'chip' | 'row';
  /** When true, wraps the row in a ContextMenu exposing rename/delete + group operations. */
  withContextMenu?: boolean;
}

function useVariableTooltip(path: string, variable: Variable): string {
  const v = useVariableVersion();
  return useMemo(() => {
    const stored = typedValueToText(variable.value);
    const lines = [path];

    if (variable.value.kind !== 'raw' || stored !== path) {
      lines.push(`Value: ${stored}`);
    }

    if (variable.value.kind !== 'raw') {
      const context = useWorkspaceStore.getState().workspace?.variableStore.getFlatContext();
      if (context) {
        const resolved = tryResolveToDisplay(variable.value, context);
        if (resolved) {
          lines.push(resolved.error ? 'Resolved: unresolved' : `Resolved: ${resolved.text}`);
        }
      }
    }

    return lines.join('\n');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, variable, v]);
}

function useIsUnresolved(variable: Variable): boolean {
  const v = useVariableVersion();
  return useMemo(() => {
    if (variable.value.kind === 'raw') return false;
    const context = useWorkspaceStore.getState().workspace?.variableStore.getFlatContext();
    if (!context) return false;
    const resolved = tryResolveToDisplay(variable.value, context);
    return resolved?.error ?? false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variable, v]);
}

/**
 * Compact count badge rendered next to a variable's name to show how many
 * consumers reference it (nodes + other variables). Tooltip breaks down the
 * count by category.
 */
function UsageBadge({ usage }: { usage: UsageInfo }) {
  const { nodeCount, variableRefCount, variableExpressionCount, compositeFieldCount } =
    usage.byCategory;
  const varRefs = variableRefCount + variableExpressionCount + compositeFieldCount;
  const tooltip = `${nodeCount} node${nodeCount === 1 ? '' : 's'}, ${varRefs} variable reference${varRefs === 1 ? '' : 's'}`;
  return (
    <span
      className="text-[9px] leading-none text-[var(--foreground-muted)] px-1 py-0.5 rounded bg-[var(--panel-bg,#1e1e1e)] shrink-0"
      title={tooltip}
    >
      {usage.total}
    </span>
  );
}

/**
 * Returns the immediate dot-path parent group for the given variable path,
 * or `null` if the path has no dots (top-level variable).
 *
 *   colors.brand.primary → "colors.brand"
 *   opacity              → null
 */
function getParentGroup(path: string): string | null {
  const idx = path.lastIndexOf('.');
  if (idx === -1) return null;
  return path.slice(0, idx);
}

/**
 * Human label for a binding target, shown in the "Apply as ..." submenu.
 * Keep concise — the submenu is for quick picking between alternatives, so
 * "Fill #1 paint" would be overkill.
 */
function formatTargetLabel(target: BindingTarget): string {
  switch (target.kind) {
    case 'fill':
      return target.field === 'paint' ? `Fill (${target.fillKey})` : `Fill opacity (${target.fillKey})`;
    case 'stroke':
      if (target.field === 'paint') return `Stroke (${target.strokeKey})`;
      if (target.field === 'width') return `Stroke width (${target.strokeKey})`;
      return `Stroke opacity (${target.strokeKey})`;
    case 'cornerRadius':
      return 'Corner Radius';
    case 'appearance':
      return 'Opacity';
    case 'appearance-visibility':
      return 'Visibility';
    case 'text':
      return `Text ${target.field}`;
    case 'transform':
      return target.field;
    case 'effect':
      return `Effect ${target.field}`;
  }
}

export function VariableRow({
  path,
  variable,
  onClick,
  icon,
  variant = 'chip',
  withContextMenu = false,
  onRename,
  onDelete,
  onRenameGroup,
  onDuplicateGroup,
  onDeleteGroup,
}: VariableRowProps) {
  const leafName = path.split('.').pop() ?? path;
  const tooltip = useVariableTooltip(path, variable);
  const isRefBroken = useIsRefBroken(variable);
  const isUnresolved = useIsUnresolved(variable);
  // Broken-ref check first (direct) — falls through to resolver-based check
  // for expression-eval failures that aren't just missing refs.
  const unresolved = isRefBroken || isUnresolved;
  const usage = useUsageCount(path);
  const usageBadge = usage && usage.total > 0 ? <UsageBadge usage={usage} /> : null;

  // Click-to-apply: when the user has a canvas selection, clicking the row
  // applies this variable to the selection via the best-match binding target.
  // With no selection, falls back to the provided `onClick` (typically opens
  // edit form). Matches Tokens Studio's primary click interaction.
  const selectedIds = useSelectedIds();
  const applyVariable = useApplyVariable();
  const handleClick = () => {
    if (selectedIds.size > 0) {
      applyVariable({ name: path, type: variable.type });
    } else {
      onClick();
    }
  };

  // "Apply as ..." submenu targets. We only surface when the first selected
  // node has >1 compatible target for this variable type (e.g. a color on a
  // node with both fill and stroke). Single-target case relies on the
  // primary click — first-match heuristic already does the right thing.
  // Uses the first selected node as the reference; applying still iterates
  // the whole selection via `useApplyVariable`.
  const nodeVersion = useSceneStore((s) => s.version);
  const applyTargets = useMemo<BindingTarget[]>(() => {
    if (selectedIds.size === 0) return [];
    const graph = useSceneStore.getState().graph;
    const firstId = selectedIds.values().next().value;
    if (!firstId) return [];
    const node = graph.getNode(firstId);
    if (!node) return [];
    return compatibleTargetsForVariable(node, variable.type);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, variable.type, nodeVersion]);

  const button = (() => {
    if (variant === 'row') {
      return (
        <button
          type="button"
          title={tooltip}
          className={`flex items-center justify-between w-full px-3 py-1.5 text-left hover:bg-[var(--surface-hover)] transition-colors ${
            unresolved ? 'border-l-2 border-red-400/60' : ''
          }`}
          onClick={handleClick}
        >
          <span className="flex items-center gap-1.5 text-[11px] text-[var(--foreground)] truncate mr-2">
            {icon}
            {leafName}
            {unresolved && <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" />}
          </span>
          <span className="flex items-center gap-1.5">
            {usageBadge}
            <ValuePreview variable={variable} />
          </span>
        </button>
      );
    }

    // Color pills render as compact round swatches (no name visible) — mirrors
    // Tokens Studio's grid display mode for color tokens. Name is shown on hover
    // via the title attribute + in the tooltip. No usage badge (no room).
    if (variable.type === 'color' && variable.value.kind === 'raw' && isRGBA(variable.value.value)) {
      return (
        <button
          type="button"
          title={`${leafName}\n${tooltip}`}
          className={`relative w-6 h-6 rounded-full border hover:ring-2 hover:ring-[var(--foreground-muted)] transition-all shrink-0 ${
            unresolved ? 'border-red-400/60' : 'border-[var(--panel-separator)]'
          }`}
          style={{ backgroundColor: rgbaToCss(variable.value.value) }}
          onClick={handleClick}
        >
          {unresolved && (
            <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-red-400" />
          )}
        </button>
      );
    }

    return (
      <button
        type="button"
        title={tooltip}
        className={`relative px-2.5 py-1 rounded-md text-[11px] font-medium text-[var(--foreground)] bg-[var(--panel-input-bg)] hover:bg-[var(--surface-hover)] transition-colors truncate max-w-[140px] flex items-center gap-1 ${
          unresolved ? 'border-l-2 border-red-400/60 pl-2' : ''
        }`}
        onClick={handleClick}
      >
        {icon}
        {leafName}
        {usageBadge}
        {unresolved && (
          <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-red-400" />
        )}
      </button>
    );
  })();

  if (!withContextMenu) return button;

  const parentGroup = getParentGroup(path);

  return (
    <ContextMenu>
      <ContextMenu.Trigger>{button}</ContextMenu.Trigger>
      <ContextMenu.Content>
        {applyTargets.length > 1 && (
          <>
            {applyTargets.map((t) => (
              <ContextMenu.Item
                key={bindingTargetKey(t)}
                onSelect={() => {
                  applyVariable(
                    { name: path, type: variable.type },
                    { target: () => t },
                  );
                }}
              >
                Apply as {formatTargetLabel(t)}
              </ContextMenu.Item>
            ))}
            <ContextMenu.Separator />
          </>
        )}
        {onRename && (
          <ContextMenu.Item onSelect={() => onRename(path)}>Rename&hellip;</ContextMenu.Item>
        )}
        {parentGroup && (
          <>
            <ContextMenu.Separator />
            {onRenameGroup && (
              <ContextMenu.Item onSelect={() => onRenameGroup(parentGroup)}>
                Rename group &ldquo;{parentGroup}&rdquo;&hellip;
              </ContextMenu.Item>
            )}
            {onDuplicateGroup && (
              <ContextMenu.Item onSelect={() => onDuplicateGroup(parentGroup)}>
                Duplicate group
              </ContextMenu.Item>
            )}
            {onDeleteGroup && (
              <ContextMenu.Item onSelect={() => onDeleteGroup(parentGroup)} destructive>
                Delete group&hellip;
              </ContextMenu.Item>
            )}
          </>
        )}
        {onDelete && (
          <>
            <ContextMenu.Separator />
            <ContextMenu.Item onSelect={() => onDelete(path)} destructive>
              Delete variable
            </ContextMenu.Item>
          </>
        )}
      </ContextMenu.Content>
    </ContextMenu>
  );
}
