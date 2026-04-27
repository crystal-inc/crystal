import { useMemo, type ReactNode } from 'react';
import { rgbaToCss, isRGBA } from '@repo/paint';
import {
  bindingTargetKey,
  compatibleTargetsForVariable,
  type BindingTarget,
  type Variable,
} from '@repo/engine/variables';
import { ContextMenu } from '@repo/ui-kit/overlays/ContextMenu';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { useSelectedIds } from '@/features/editor/core/hooks';
import { useApplyVariable, useResolvedValue } from '../hooks';
import { typedValueToText } from '../domain/format';
import { getLeafName, getParentPath } from '../domain/pathUtils';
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
  /** Pixel left padding for the `row` variant — used by tree rendering to
   *  express nesting depth. Ignored for `chip`. */
  paddingLeft?: number;
}

/** Builds the row's tooltip text + unresolved flag from the shared resolver. */
function useRowTooltip(path: string, variable: Variable): { tooltip: string; unresolved: boolean } {
  const resolved = useResolvedValue(variable.value);
  return useMemo(() => {
    const stored = typedValueToText(variable.value);
    const lines = [path];
    if (variable.value.kind !== 'raw' || stored !== path) {
      lines.push(`Value: ${stored}`);
    }
    if (resolved) {
      lines.push(resolved.error ? 'Resolved: unresolved' : `Resolved: ${resolved.text}`);
    }
    return { tooltip: lines.join('\n'), unresolved: resolved?.error ?? false };
  }, [path, variable, resolved]);
}

/** Friendly label for a single text-component field. */
const TEXT_FIELD_LABEL: Record<string, string> = {
  fontFamily: 'Font Family',
  fontSize: 'Font Size',
  fontWeight: 'Font Weight',
  lineHeight: 'Line Height',
  letterSpacing: 'Letter Spacing',
  paragraphSpacing: 'Paragraph Spacing',
  textCase: 'Text Case',
  textDecoration: 'Text Decoration',
  content: 'Text Content',
};

const TRANSFORM_FIELD_LABEL: Record<string, string> = {
  x: 'X',
  y: 'Y',
  width: 'Width',
  height: 'Height',
  rotation: 'Rotation',
};

const EFFECT_FIELD_LABEL: Record<string, string> = {
  color: 'Shadow Color',
  offsetX: 'Shadow Offset X',
  offsetY: 'Shadow Offset Y',
  radius: 'Shadow Blur',
  spread: 'Shadow Spread',
};

const LAYOUT_FIELD_LABEL: Record<string, string> = {
  paddingTop: 'Padding Top',
  paddingRight: 'Padding Right',
  paddingBottom: 'Padding Bottom',
  paddingLeft: 'Padding Left',
  gap: 'Gap',
};

/**
 * Builds human labels for every applicable target. Numbers fills / strokes
 * / effects when there's more than one of the same kind so the menu reads
 * "Fill 1 / Fill 2" rather than "Fill (abc-123) / Fill (def-456)".
 */
function buildTargetLabels(targets: readonly BindingTarget[]): string[] {
  const fillCount = targets.filter((t) => t.kind === 'fill').length;
  const strokeCount = targets.filter((t) => t.kind === 'stroke').length;
  const effectCount = targets.filter((t) => t.kind === 'effect').length;
  let fillSeen = 0;
  let strokeSeen = 0;
  let effectSeen = 0;

  return targets.map((target) => {
    switch (target.kind) {
      case 'fill': {
        fillSeen += 1;
        const suffix = fillCount > 1 ? ` ${fillSeen}` : '';
        return target.field === 'paint' ? `Fill${suffix}` : `Fill${suffix} Opacity`;
      }
      case 'stroke': {
        strokeSeen += 1;
        const suffix = strokeCount > 1 ? ` ${strokeSeen}` : '';
        if (target.field === 'paint') return `Stroke${suffix}`;
        if (target.field === 'width') return `Stroke${suffix} Width`;
        return `Stroke${suffix} Opacity`;
      }
      case 'effect': {
        effectSeen += 1;
        const suffix = effectCount > 1 ? ` ${effectSeen}` : '';
        const field = EFFECT_FIELD_LABEL[target.field] ?? target.field;
        return `${field}${suffix}`;
      }
      case 'cornerRadius':
        return 'Corner Radius';
      case 'appearance':
        return 'Opacity';
      case 'appearance-visibility':
        return 'Visibility';
      case 'text':
        return TEXT_FIELD_LABEL[target.field] ?? target.field;
      case 'transform':
        return TRANSFORM_FIELD_LABEL[target.field] ?? target.field;
      case 'layout':
        return LAYOUT_FIELD_LABEL[target.field] ?? target.field;
      case 'borderSide':
        return `Border ${target.side} ${target.aspect}`;
    }
  });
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
  const handleClick = () => {
    if (selectedIds.size > 0) {
      applyVariable({ name: path, type: variable.type });
    } else {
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

  const applyTargetLabels = useMemo(() => buildTargetLabels(applyTargets), [applyTargets]);

  const button = (() => {
    if (variant === 'row') {
      return (
        <button
          type="button"
          title={tooltip}
          style={paddingLeft !== undefined ? { paddingLeft } : undefined}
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
            <ValuePreview variable={variable} />
          </span>
        </button>
      );
    }

    // Color pills render as compact round swatches (no name visible) — name
    // is shown on hover via the title attribute + in the tooltip.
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
        {unresolved && (
          <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-red-400" />
        )}
      </button>
    );
  })();

  if (!withContextMenu) return button;

  const parentGroup = getParentPath(path);

  return (
    <ContextMenu>
      <ContextMenu.Trigger>{button}</ContextMenu.Trigger>
      <ContextMenu.Content>
        {applyTargets.length > 0 && (
          <>
            {applyTargets.map((t, i) => (
              <ContextMenu.Item
                key={bindingTargetKey(t)}
                onSelect={() => {
                  applyVariable(
                    { name: path, type: variable.type },
                    { target: () => t },
                  );
                }}
              >
                Apply to {applyTargetLabels[i]}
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
