import { ContextMenu } from '@repo/ui-kit/overlays';
import { MoreHorizontal } from '@repo/ui-kit/icons';

/**
 * The three dots on the Component section header.
 *
 * Styled as the sibling of `SectionAddButton` — the established look for a
 * section-header action: always visible, muted until hovered.
 */
export function Trigger() {
  return (
    <ContextMenu.ButtonTrigger
      label="Instance options"
      className="flex items-center justify-center w-5 h-5 rounded-md cursor-pointer text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors"
    >
      <MoreHorizontal size={14} />
    </ContextMenu.ButtonTrigger>
  );
}
