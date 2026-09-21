import { ContextMenu } from '@repo/ui-kit/overlays';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Wrap in frame" item — rendered when `meta.canWrap` is true. */
export function WrapInFrameItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canWrap) return null;
  return (
    <ContextMenu.Item
      onSelect={actions.wrapInContainer}
      shortcut={<MenuShortcutBadge keys={SHORTCUT_KEYS['wrap-in-frame']} />}
    >
      Wrap in frame
    </ContextMenu.Item>
  );
}
