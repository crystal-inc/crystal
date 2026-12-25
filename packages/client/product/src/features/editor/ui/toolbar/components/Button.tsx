import type { ReactNode } from 'react';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { MenuRow, Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { useMenuContext } from './Menu';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { formatShortcutKeys } from '@/shared/utils/keyboard';
import { SelectionBubble } from './SelectionBubble';
import { useToolbarContext } from '../context/ToolbarContext';
import {
  TOOLBAR_SELECTED_INK_CLASS_NAME,
  toolbarControlGeometryClassName,
} from '../metrics';

interface ToolbarButtonProps {
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
  label?: string;
  shortcut?: string[];
  className?: string;
  /** An unavailable tool: shown, explained by its label, not selectable. */
  disabled?: boolean;
}

/** Toolbar button. Renders as dropdown item when inside Menu.Items context. */
export function ToolbarButton({
  active = false,
  onClick,
  children,
  label,
  shortcut,
  className,
  disabled = false,
}: ToolbarButtonProps) {
  // Hooks must run unconditionally and in the same order on every render:
  // call them up front, then branch the JSX below.
  const menuCtx = useMenuContext();
  const { state } = useToolbarContext();
  const isCompact = state.variant === 'compact';
  const isUnifiedHorizontal =
    state.orientation === 'horizontal' && state.variant === 'default';
  const ownsSelection =
    isUnifiedHorizontal && active && state.selectionOwner === 'tool';

  // Inside Menu dropdown: render as item row
  if (menuCtx) {
    return (
      <MenuRow
        aria-label={label}
        // A menu of sub-tools is a choice among alternatives (exactly one is in
        // effect) so each row is a radio item, not a toggle. `aria-pressed` is
        // not allowed on a menu item at all, and a row that says nothing leaves
        // a screen-reader user unable to tell which sub-tool is running.
        role='menuitemradio'
        aria-checked={active}
        disabled={disabled}
        onClick={() => {
          onClick?.();
          menuCtx.closeMenu();
        }}
        icon={children}
        trailing={shortcut ? <MenuShortcutBadge keys={shortcut} /> : undefined}
        className={className}
      >
        {label && <span className='whitespace-nowrap'>{label}</span>}
      </MenuRow>
    );
  }

  // Default-horizontal owns the shared selection surface; legacy variants use token-driven selection.
  const button = (
    <ToolIconButton
      active={active}
      showIndicator={!isCompact && !isUnifiedHorizontal}
      activeClassName={
        isUnifiedHorizontal
          ? TOOLBAR_SELECTED_INK_CLASS_NAME
          : 'text-primary [&_svg]:fill-current'
      }
      onClick={onClick}
      disabled={disabled}
      // A tool button is a TOGGLE: it stays on until another tool takes over.
      // Without this, assistive technology is told the text tool was pressed but
      // never that it is the one currently in effect, while the tools that open
      // menus, which carry the attribute, announce theirs.
      aria-pressed={active}
      icon={
        <>
          {ownsSelection ? <SelectionBubble /> : null}
          <span className='relative z-10 flex items-center justify-center'>
            {children}
          </span>
        </>
      }
      className={cn(
        isUnifiedHorizontal ? 'rounded-lg' : 'rounded-full',
        toolbarControlGeometryClassName(isCompact, isUnifiedHorizontal),
        className,
      )}
    />
  );
  return label ? (
    <Tooltip label={label} shortcut={shortcut && formatShortcutKeys(shortcut)}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}
