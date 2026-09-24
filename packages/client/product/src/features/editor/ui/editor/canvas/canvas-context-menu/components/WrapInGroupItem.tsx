import { ContextMenu } from '@repo/ui-kit/overlays';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Wrap in group" item — rendered when `meta.canGroup` is true (same
 *  eligibility as "Wrap in frame": no `rootOnly` node in the selection). */
export function WrapInGroupItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canGroup) return null;
  return (
    <ContextMenu.Item
      onSelect={actions.wrapInGroup}
      shortcut={<MenuShortcutBadge keys={SHORTCUT_KEYS.group} />}
    >
      Wrap in group
    </ContextMenu.Item>
  );
}
