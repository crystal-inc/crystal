import { ContextMenu } from '@repo/ui-kit/overlays';
import {
  LAYER_ORDER_SHORTCUT_IDS,
  SHORTCUT_KEYS,
} from '@/features/editor/core/constants/shortcuts';
import { LAYER_ORDER_LABELS } from '@/features/editor/core/operations/reorderLayers';
import { MenuShortcutBadge } from '@/shared/app-shell/menu/ShortcutBadge';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

export function LayerOrderItems() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canReorderLayers) return null;
  return (
    <>
      <ContextMenu.Separator />
      {(['front', 'back'] as const).map((direction) => (
        <ContextMenu.Item
          key={direction}
          onSelect={() => actions.reorderLayers(direction)}
          shortcut={
            <MenuShortcutBadge
              keys={SHORTCUT_KEYS[LAYER_ORDER_SHORTCUT_IDS[direction]]!}
            />
          }
        >
          {LAYER_ORDER_LABELS[direction]}
        </ContextMenu.Item>
      ))}
      <ContextMenu.Separator />
    </>
  );
}
