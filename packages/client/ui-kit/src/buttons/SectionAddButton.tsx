import { Plus } from 'lucide-react';
import { cn } from '../utils/cn';

interface SectionAddButtonProps {
  /** Click handler. The event is forwarded so callers that anchor a popover to
   *  the trigger (e.g. the variables create modal) can read `e.currentTarget`. */
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  /** Accessible name — also the tooltip. */
  label: string;
  className?: string;
}

/**
 * The `+` affordance on a section header — used across the left panel (Pages,
 * variable groups) AND the right properties panel (Fill / Stroke / Effects). A
 * small square icon button with the panel's muted→foreground hover and a subtle
 * hover background, ALWAYS visible (never hover-gated). Shared so every section's
 * add control reads identically.
 */
export function SectionAddButton({ onClick, label, className }: SectionAddButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        'flex items-center justify-center w-5 h-5 rounded-md cursor-pointer text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors',
        className,
      )}
    >
      <Plus size={14} />
    </button>
  );
}
