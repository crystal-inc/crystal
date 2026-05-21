import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Select all with same fill" — single-selection only, gated on the
 *  focused node carrying a non-empty fills collection. */
export function SelectAllWithSameFillItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canSelectSameFill) return null;
  return (
    <ContextMenu.Item onSelect={actions.selectAllWithSameFill}>
      Select all with same fill
    </ContextMenu.Item>
  );
}
