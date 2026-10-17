import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

export function OpenInFocusItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canFocus) return null;
  return (
    <ContextMenu.Item onSelect={actions.openInFocus}>Focus</ContextMenu.Item>
  );
}
