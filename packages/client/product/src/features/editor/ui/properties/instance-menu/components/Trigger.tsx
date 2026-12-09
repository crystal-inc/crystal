import { ContextMenu } from '@repo/ui-kit/overlays';
import { MoreHorizontal } from '@repo/ui-kit/icons';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';

/**
 * The three dots on the Component section header.
 *
 * Wears the shared section-header action look — the same one `SectionAddButton`
 * wears, so the two read as siblings and stay that way when it is retuned.
 */
export function Trigger() {
  return (
    <ContextMenu.ButtonTrigger
      label='Instance options'
      className={SECTION_HEADER_ACTION_CLASS}
    >
      <MoreHorizontal size={14} />
    </ContextMenu.ButtonTrigger>
  );
}
