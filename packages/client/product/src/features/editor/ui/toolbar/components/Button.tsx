import type { ReactNode } from 'react';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { cn } from '@repo/ui-kit/utils/cn';
import { menuItemClassName } from '@/shared/app-shell/menu/item/menuItemClassName';
import { useMenuContext } from './Menu';
import { ToolbarShortcutBadge } from './ShortcutBadge';
import { SelectionBubble } from './SelectionBubble';
import { useToolbarContext } from '../context/ToolbarContext';

interface ToolbarButtonProps {
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
  title?: string;
  label?: string;
  shortcut?: string[];
  className?: string;
}

/** Toolbar button. Renders as dropdown item when inside Menu.Items context. */
export function ToolbarButton({
  active = false,
  onClick,
  children,
  title,
  label,
  shortcut,
  className,
}: ToolbarButtonProps) {
  // Hooks must run unconditionally and in the same order on every render —
  // call them up front, then branch the JSX below.
  const menuCtx = useMenuContext();
  const { state } = useToolbarContext();
  const isCompact = state.variant === 'compact';
  const isUnifiedHorizontal =
    state.orientation === 'horizontal' && state.variant === 'default';
  const ownsSelection =
    isUnifiedHorizontal && active && state.selectionOwner === 'tool';

  // Inside Menu dropdown — render as item row
  if (menuCtx) {
    return (
      <button
        type='button'
        aria-label={label ?? title}
        // A menu of sub-tools is a choice among alternatives — exactly one is in
        // effect — so each row is a radio item, not a toggle. `aria-pressed` is
        // not allowed on a menu item at all, and a row that says nothing leaves
        // a screen-reader user unable to tell which sub-tool is running.
        role='menuitemradio'
        aria-checked={active}
        onClick={() => {
          onClick?.();
          menuCtx.closeMenu();
        }}
        className={menuItemClassName('interactive', className, {
          density: 'comfortable',
          selectionSurface: 'toolbar',
        })}
      >
        {children}
        {label && <span className='whitespace-nowrap'>{label}</span>}
        {shortcut && <ToolbarShortcutBadge keys={shortcut} active={active} />}
      </button>
    );
  }

  // Default-horizontal owns the shared selection surface; legacy variants use token-driven selection.
  return (
    <ToolIconButton
      active={active}
      showIndicator={!isCompact && !isUnifiedHorizontal}
      activeClassName={
        isUnifiedHorizontal
          ? 'text-foreground'
          : 'text-primary [&_svg]:fill-current'
      }
      onClick={onClick}
      title={title}
      aria-label={label ?? title}
      // A tool button is a TOGGLE: it stays on until another tool takes over.
      // Without this, assistive technology is told the text tool was pressed but
      // never that it is the one currently in effect — while the tools that open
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
        isCompact
          ? 'h-5 w-8 [&_svg]:!h-3.5 [&_svg]:!w-3.5'
          : isUnifiedHorizontal
            ? 'h-10 w-10 [&_svg]:!h-[18px] [&_svg]:!w-[18px]'
            : 'h-8 w-8',
        className,
      )}
    />
  );
}
