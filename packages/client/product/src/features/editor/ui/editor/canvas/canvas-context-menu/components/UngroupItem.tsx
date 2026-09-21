import { ContextMenu } from '@repo/ui-kit/overlays';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Ungroup" item — rendered when every selected node is unwrappable
 *  (frame or section today). */
export function UngroupItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canUngroup) return null;
  return (
    <ContextMenu.Item
      onSelect={actions.ungroup}
      shortcut={<MenuShortcutBadge keys={SHORTCUT_KEYS.ungroup} />}
    >
      Ungroup
    </ContextMenu.Item>
  );
}
