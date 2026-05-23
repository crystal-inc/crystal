import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Select all with same stroke" — single-selection only, gated on the
 *  focused node carrying a non-empty strokes collection. */
export function SelectAllWithSameStrokeItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canSelectSameStroke) return null;
  return (
    <ContextMenu.Item onSelect={actions.selectAllWithSameStroke}>
      Select all with same stroke
    </ContextMenu.Item>
  );
}
