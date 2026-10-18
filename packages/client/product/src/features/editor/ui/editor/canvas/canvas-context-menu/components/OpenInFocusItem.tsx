import { ContextMenu } from '@repo/ui-kit/overlays';
import {
  FOCUS_SHORTCUT_ID,
  SHORTCUT_KEYS,
} from '@/features/editor/core/constants';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

export function OpenInFocusItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canFocus) return null;
  return (
    <ContextMenu.Item
      onSelect={actions.openInFocus}
      shortcut={<MenuShortcutBadge keys={SHORTCUT_KEYS[FOCUS_SHORTCUT_ID]!} />}
    >
      Focus
    </ContextMenu.Item>
  );
}
