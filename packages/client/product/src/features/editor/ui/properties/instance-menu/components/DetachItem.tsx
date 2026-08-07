import { ContextMenu } from '@repo/ui-kit/overlays';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { formatShortcutKeys } from '@/shared/utils/keyboard';
import { useInstanceMenu } from '../context/InstanceMenuContext';

/**
 * "Detach instance" — the hint is read from the shortcut table rather than
 * spelled out here, so rebinding the key rebinds the label with it.
 */
export function DetachItem() {
  const { actions } = useInstanceMenu();
  return (
    <ContextMenu.Item
      onSelect={actions.detach}
      shortcut={formatShortcutKeys(SHORTCUT_KEYS['detach-instance'] ?? [])}
    >
      Detach instance
    </ContextMenu.Item>
  );
}
