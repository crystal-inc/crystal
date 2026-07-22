import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Select all with same type" — single-selection only. */
export function SelectAllWithSameTypeItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canSelectSameType) return null;
  return (
    <ContextMenu.Item onSelect={actions.selectAllWithSameType}>
      Select all with same type
    </ContextMenu.Item>
  );
}
