import type { ReactNode } from 'react';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { formatShortcutKeys } from '@/shared/utils/keyboard';

interface ToolbarTextButtonProps {
  /** The visible words; also the accessible name unless `label` says more. */
  children: ReactNode;
  /** A leading icon. */
  icon?: ReactNode;
  /** Accessible name and tooltip, when the words alone are too short. */
  label?: string;
  /** Shown in the tooltip; needs `label`. */
  shortcut?: string[];
  onClick?: () => void;
  /** `primary`: the bar's one emphasised action. */
  tone?: 'default' | 'primary';
  className?: string;
}

/**
 * A toolbar ACTION that says what it does in words, beside the icon-only
 * tools: Play, Show in editor. Sized to the tools' height; an action, never a
 * toggle, so it carries no pressed state.
 */
export function ToolbarTextButton({
  children,
  icon,
  label,
  shortcut,
  onClick,
  tone = 'default',
  className,
}: ToolbarTextButtonProps) {
  const button = (
    <button
      type='button'
      aria-label={label}
      onClick={onClick}
      className={cn(
        'flex h-10 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-label font-medium transition-colors focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none [&_svg]:shrink-0',
        tone === 'primary'
          ? 'bg-[var(--prototype,var(--accent))] text-[var(--prototype-foreground,var(--white))] hover:brightness-110'
          : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
  return label ? (
    <Tooltip label={label} shortcut={shortcut && formatShortcutKeys(shortcut)}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}
