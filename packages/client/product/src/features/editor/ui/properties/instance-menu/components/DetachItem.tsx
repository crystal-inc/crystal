import { ContextMenu } from '@repo/ui-kit/overlays';
import {
  DETACH_INSTANCE_SHORTCUT_ID,
  SHORTCUT_KEYS,
} from '@/features/editor/core/constants';
import { formatShortcutKeys } from '@/shared/utils/keyboard';
import { useInstanceMenu } from '../context/InstanceMenuContext';

/**
 * "Detach instance" — the hint is read from the shortcut table rather than
 * spelled out here, so rebinding the key rebinds the label with it. Indexed by
 * the same constant the table entry is written with, so the lookup cannot miss.
 */
export function DetachItem() {
  const { actions, meta } = useInstanceMenu();
  if (!meta.canDetach) return null;
  return (
    <ContextMenu.Item
      onSelect={actions.detach}
      shortcut={formatShortcutKeys(SHORTCUT_KEYS[DETACH_INSTANCE_SHORTCUT_ID])}
    >
      Detach instance
    </ContextMenu.Item>
  );
}
