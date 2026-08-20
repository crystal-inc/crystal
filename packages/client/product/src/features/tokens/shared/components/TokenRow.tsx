import { useMemo, type ReactNode } from 'react';
import { rgbaToCss, rgbaToHex8 } from '@repo/paint';
import {
  compatibleTargetsForToken,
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
import {
  useResolvedColor,
  useResolvedValue,
} from '@/features/editor/core/values/hooks';
import type { DisplayColor } from '@/features/editor/core/values/resolve/resolveColorForDisplay';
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
  /**
   * Whether a layer may TAKE this Token. `false` renders it inert: readable,
   * hoverable for its value, reachable by keyboard — and with NO click handler
   * and no apply menu, so there is no path from a press to a write.
   *
   * The absence is the point. `aria-disabled` is advisory and the browser still
   * fires `click` on such a button, so a guard inside the handler would be a
   * write path that merely declines today. Not wiring the handler is the same
   * promise made structurally.
   *
   * Default `true` — a Token in an enabled Set is applicable, which is nearly
   * every Token on nearly every surface.
   */
  applicable?: boolean;
}

/**
 * Builds the row's tooltip text + unresolved flag from the shared resolver.
 *
 * A colour reports through `color` rather than through the generic resolver.
 * The generic one only speaks up for a source carrying a reference, so a
 * literal colour lightened by its own modifier would go unreported — and that
 * Token's swatch shows the lightened colour, which the tooltip then failed to
 * account for. `color` is total over colour Tokens, so the line and the swatch
 * are two readings of the same answer.
 */
function useRowTooltip(
  path: string,
  token: Token,
  color: DisplayColor | null,
): { tooltip: string; unresolved: boolean } {
  const resolved = useResolvedValue(token.value);
  return useMemo(() => {
    const stored = tokenValueToSourceText(token.value);
    const lines = [path];
    if (stored && stored !== path) {
      lines.push(`Value: ${stored}`);
    }
    const resolvedLine = resolvedTooltipLine(color, resolved);
    // A literal already reads as its own resolution — repeating it as a second
    // identical line says nothing and only makes the two lines look like a
    // disagreement waiting to happen.
    if (resolvedLine !== null && resolvedLine !== `Resolved: ${stored}`) {
      lines.push(resolvedLine);
    }
    return {
      tooltip: lines.join('\n'),
      unresolved:
        color !== null ? color.kind === 'unresolved' : (resolved?.error ?? false),
    };
  }, [path, token, resolved, color]);
}

/** The tooltip's "Resolved: …" line, or `null` when there is nothing to add. */
function resolvedTooltipLine(
  color: DisplayColor | null,
  resolved: { text: string; error: boolean } | null,
): string | null {
  if (color !== null) {
    return color.kind === 'color'
      ? // Eight digits, alpha included: this line is the exact answer, and a
        // six-digit one would quietly drop a translucent Token's alpha AND
        // stop matching its own stored literal, so the line below would print
        // the same value twice.
        `Resolved: ${rgbaToHex8(color.rgba)}`
      : // Naming the reason is the difference between the panel reporting a
        // problem and the panel shrugging: "unresolved" alone leaves a typo, a
        // disabled Set and a reference loop looking identical.
        `Resolved: unresolved — ${color.reason}`;
  }
  if (resolved === null) return null;
  return resolved.error ? 'Resolved: unresolved' : `Resolved: ${resolved.text}`;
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
  applicable = true,
}: TokenRowProps) {
  const leafName = getLeafName(path);
  // `null` for every type but colour, which is what keeps the swatch below out
  // of the way of a spacing or a font-family chip.
  const swatchColor = useResolvedColor(token.value);
  const { tooltip, unresolved } = useRowTooltip(path, token, swatchColor);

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

  // Inert: no handler rather than a declining one, and `aria-disabled` rather
  // than `disabled` — the row stays in the tab order and is announced as
  // unavailable, which is the promise being made ("read these, don't apply
  // them"). `disabled` would take it out of the tab order and out of a screen
  // reader's element navigation, which promises something else: that there is
  // nothing here to read.
  const press = applicable ? handleClick : undefined;
  const inertProps = applicable ? {} : { 'aria-disabled': true as const };

  const button = (() => {
    if (variant === 'row') {
      return (
        <button
          type='button'
          title={tooltip}
          {...inertProps}
          style={paddingLeft !== undefined ? { paddingLeft } : undefined}
          className={cn(
            'flex items-center justify-between w-full px-3 py-1.5 text-left transition-colors',
            applicable
              ? 'hover:bg-[var(--surface-hover)]'
              : 'cursor-default opacity-60',
            unresolved && 'border-l-2 border-red-400/60',
          )}
          onClick={press}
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
    //
    // The swatch shows what the Token RESOLVES to, not what its source string
    // happens to spell. `{primitives.color.base}` is a designer saying "the
    // brand colour", and the answer to that is a colour — reading the source as
    // CSS gave `null` for every reference, so exactly the Tokens a library is
    // built out of were the ones drawn as if they had no colour at all. When
    // there is no colour to show the type icon returns and the unresolved
    // markers below carry the news, because a swatch painted black would be a
    // fresh lie in place of the old one.
    return (
      <button
        type='button'
        title={tooltip}
        // Not a toggle: pressed says "this Token is on the selection", which is
        // exactly what `aria-pressed` means for an apply control.
        aria-pressed={applied}
        {...inertProps}
        className={cn(
          'relative flex max-w-[180px] items-center gap-1.5 rounded-md px-2.5 py-1 text-label font-medium',
          'transition-[color,background-color,transform]',
          // Nothing on hover. A chip is one of dozens in a wrapped run, and a
          // surface that lights under the pointer turns scanning the list into
          // a flicker. What it owes the user is the PRESS — the same give the
          // canvas controls have, so a click reads as landing somewhere.
          //
          // An inert chip owes the opposite: the give is the whole signal that
          // a press lands, so a chip that cannot be applied must not have it.
          // It recedes instead — the same reduced presence a Set row takes when
          // it is not participating, so "this is here but not in play" reads
          // the same wherever the surface says it.
          applicable
            ? 'active:scale-95 motion-reduce:active:scale-100'
            : 'cursor-default opacity-60',
          applied
            ? 'bg-app-inverted text-app-inverted-foreground'
            : 'bg-[var(--panel-input-bg)] text-[var(--foreground)]',
          unresolved && 'border-l-2 border-red-400/60 pl-2',
        )}
        onClick={press}
      >
        {swatchColor?.kind === 'color' ? (
          <span
            aria-hidden='true'
            className='h-3 w-3 shrink-0 rounded-full border border-[var(--panel-separator)]'
            style={{ backgroundColor: rgbaToCss(swatchColor.rgba) }}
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
        {/* The other way in. Leaving it open would make `applicable` a claim
         *  about the left button rather than about the Token. */}
        {applicable && applyMenu.length > 0 && (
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
