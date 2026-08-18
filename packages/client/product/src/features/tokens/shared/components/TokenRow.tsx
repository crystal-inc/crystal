import { useMemo, type ReactNode } from 'react';
import { rgbaToCss, cssToRgba } from '@repo/paint';
import {
  compatibleTargetsForToken,
  hasSource,
  type BindingTarget,
  type Token,
  type TokenType,
} from '@repo/engine/tokens';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useSceneWithVersion,
  useSelectedIds,
} from '@/features/editor/core/hooks';
import { useApplyToken } from '../hooks';
import { useResolvedValue } from '@/features/editor/core/values/hooks';
import { tokenValueToSourceText } from '@/features/editor/core/values/resolve/format';
import { getLeafName } from '../domain/pathUtils';
import { ValuePreview } from '@/features/editor/ui/values/ValuePreview';
import { buildApplyMenu, type ApplyMenuNode } from './buildApplyMenu';

/**
 * Where a Token can move and how to send it there. One value rather than a
 * targets/handler pair: the two are meaningless apart, and every surface that
 * offers the move has to pass both.
 */
export interface MoveToSetAction {
  readonly targets: readonly { readonly id: string; readonly name: string }[];
  readonly onSelect: (path: string, toSetId: string) => void;
}

interface TokenRowProps {
  path: string;
  token: Token;
  /** Carries the originating click event (when available) so the caller can
   *  anchor the edit modal at the row's screen rect. The context-menu "Edit"
   *  path fires it with no event — the caller falls back to a centered modal. */
  onEdit?: (e?: React.MouseEvent) => void;
  onDelete?: (path: string) => void;
  /** Copy this Token beside itself. Omitted → no Duplicate entry. */
  onDuplicate?: (path: string) => void;
  /** Move-between-Sets affordance: where it can go, and how to send it. */
  moveToSet?: MoveToSetAction;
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
  /**
   * This Token is bound somewhere on the current selection. Chips say so by
   * going dark, so a glance at the panel answers "what is on this element?"
   * without opening anything. The list computes it once for every chip.
   */
  applied?: boolean;
}

/** Builds the row's tooltip text + unresolved flag from the shared resolver. */
function useRowTooltip(
  path: string,
  token: Token,
): { tooltip: string; unresolved: boolean } {
  const resolved = useResolvedValue(token.value);
  return useMemo(() => {
    const stored = tokenValueToSourceText(token.value);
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
  }, [path, token, resolved]);
}

/** Recursively render a single ApplyMenuNode to ContextMenu primitives. */
function renderMenuNode(
  node: ApplyMenuNode,
  applyFanout: (legs: BindingTarget[]) => void,
  applyToken: ReturnType<typeof useApplyToken>,
  token: { name: string; type: TokenType },
  keyPrefix: string,
): ReactNode {
  const key = `${keyPrefix}/${node.label}`;
  if (node.kind === 'sub') {
    return (
      <ContextMenu.Sub key={key}>
        <ContextMenu.SubTrigger>{node.label}</ContextMenu.SubTrigger>
        <ContextMenu.SubContent>
          {node.children.map((c) =>
            renderMenuNode(c, applyFanout, applyToken, token, key),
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
          applyToken(token, { target: () => target });
        }
      }}
    >
      Apply to {node.label}
    </ContextMenu.Item>
  );
}

export function TokenRow({
  path,
  token,
  onClick,
  icon,
  variant = 'chip',
  withContextMenu = false,
  onEdit,
  onDelete,
  onDuplicate,
  moveToSet,
  paddingLeft,
  applied = false,
}: TokenRowProps) {
  const leafName = getLeafName(path);
  const { tooltip, unresolved } = useRowTooltip(path, token);

  // Click-to-apply: when the user has a canvas selection, clicking the row
  // applies this token to the selection via the best-match binding target.
  // With no selection, falls back to the provided `onClick` (typically opens
  // edit form).
  const selectedIds = useSelectedIds();
  const applyToken = useApplyToken();
  const { getNode, version: nodeVersion } = useSceneWithVersion();
  // Inline fanout for "All paddings", "Horizontal", "Sizing All" etc. — apply
  // a token to several explicit targets in ONE labeled transaction. Each
  // target is checked for compatibility per node; incompatible legs are
  // silently skipped, the rest still apply. No toggle semantics — fanout
  // always applies, never unbinds.
  const applyTokenFanout = (
    v: { name: string; type: TokenType },
    targets: BindingTarget[],
  ) => {
    if (selectedIds.size === 0 || targets.length === 0) return;
    void applyToken(v, { targets });
  };
  const handleClick = () => {
    if (selectedIds.size > 0) {
      applyToken({ name: path, type: token.type });
    } else if (onClick) {
      onClick();
    }
  };

  // "Apply to ..." menu — every applicable target on the first selected
  // node is offered explicitly, even when there's only one. Right-click
  // intent is "pick a slot", so listing the single option is still useful
  // confirmation. Uses the first selected node as the reference; applying
  // still iterates the whole selection via `useApplyToken`.
  const applyTargets = useMemo<BindingTarget[]>(() => {
    if (selectedIds.size === 0) return [];
    const firstId = selectedIds.values().next().value;
    if (!firstId) return [];
    const node = getNode(firstId);
    if (!node) return [];
    return compatibleTargetsForToken(node, token.type);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, token.type, nodeVersion, getNode]);

  const applyMenu = useMemo(
    () => buildApplyMenu(token.type, applyTargets),
    [token.type, applyTargets],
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
            <ValuePreview token={token} />
          </span>
        </button>
      );
    }

    // A chip shows the Token's NAME. That is what a designer scans for, and it
    // is the one thing every type has; the value is a hover away in `title`,
    // and for a colour it is also right there in the swatch.
    const colorLiteralRgba =
      token.type === 'color' && hasSource(token.value) && token.value.source
        ? cssToRgba(token.value.source)
        : null;

    return (
      <button
        type='button'
        title={tooltip}
        // Not a toggle: pressed says "this Token is on the selection", which is
        // exactly what `aria-pressed` means for an apply control.
        aria-pressed={applied}
        className={cn(
          'relative flex max-w-[180px] items-center gap-1.5 rounded-md px-2.5 py-1 text-label font-medium',
          // Nothing on hover. A chip is one of dozens in a wrapped run, and a
          // surface that lights under the pointer turns scanning the list into
          // a flicker. What it owes the user is the PRESS — the same give the
          // canvas controls have, so a click reads as landing somewhere.
          'transition-[color,background-color,transform] active:scale-95 motion-reduce:active:scale-100',
          applied
            ? 'bg-app-inverted text-app-inverted-foreground'
            : 'bg-[var(--panel-input-bg)] text-[var(--foreground)]',
          unresolved && 'border-l-2 border-red-400/60 pl-2',
        )}
        onClick={handleClick}
      >
        {colorLiteralRgba ? (
          <span
            aria-hidden='true'
            className='h-3 w-3 shrink-0 rounded-full border border-[var(--panel-separator)]'
            style={{ backgroundColor: rgbaToCss(colorLiteralRgba) }}
          />
        ) : (
          icon
        )}
        <span className='truncate'>{leafName}</span>
        {unresolved && (
          <span className='absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-red-400' />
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
                  applyTokenFanout(
                    { name: path, type: token.type },
                    legs,
                  ),
                applyToken,
                { name: path, type: token.type },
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
        {onDuplicate && (
          <ContextMenu.Item onSelect={() => onDuplicate(path)}>
            Duplicate
          </ContextMenu.Item>
        )}
        {moveToSet && moveToSet.targets.length > 0 && (
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger>Move to set</ContextMenu.SubTrigger>
            <ContextMenu.SubContent>
              {moveToSet.targets.map((target) => (
                <ContextMenu.Item
                  key={target.id}
                  onSelect={() => moveToSet.onSelect(path, target.id)}
                >
                  {target.name}
                </ContextMenu.Item>
              ))}
            </ContextMenu.SubContent>
          </ContextMenu.Sub>
        )}
        {onDelete && (
          <>
            {(onEdit || onDuplicate || moveToSet) && <ContextMenu.Separator />}
            <ContextMenu.Item onSelect={() => onDelete(path)} destructive>
              Delete Token
            </ContextMenu.Item>
          </>
        )}
      </ContextMenu.Content>
    </ContextMenu>
  );
}
