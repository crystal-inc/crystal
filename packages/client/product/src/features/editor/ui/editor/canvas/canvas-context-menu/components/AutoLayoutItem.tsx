import { ContextMenu } from '@repo/ui-kit/overlays';
import {
  ADD_AUTO_LAYOUT_SHORTCUT_ID,
  REMOVE_AUTO_LAYOUT_SHORTCUT_ID,
  SHORTCUT_KEYS,
} from '@/features/editor/core/constants';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** One context command: add when absent, remove when already present. */
export function AutoLayoutItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (meta.autoLayoutAction === null) return null;

  const adding = meta.autoLayoutAction === 'add';
  return (
    <ContextMenu.Item
      onSelect={adding ? actions.addAutoLayout : actions.removeAutoLayout}
      shortcut={
        <MenuShortcutBadge
          keys={
            SHORTCUT_KEYS[
              adding
                ? ADD_AUTO_LAYOUT_SHORTCUT_ID
                : REMOVE_AUTO_LAYOUT_SHORTCUT_ID
            ]
          }
        />
      }
    >
      {adding ? 'Add auto layout' : 'Remove auto layout'}
    </ContextMenu.Item>
  );
}
