import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** Separator between the structural-mutation items (Wrap/Convert/Ungroup) and
 *  the selection-pivot items (Select all with same …). Self-gating: only
 *  renders when at least one item is visible on both sides — avoids a
 *  dangling line when only one group has eligible items. */
export function SelectSameSeparator() {
  const { meta } = useCanvasContextMenu();
  const mutateVisible =
    meta.canWrap ||
    meta.canConvertToSection ||
    meta.canConvertToFrame ||
    meta.canUngroup ||
    meta.autoLayoutAction !== null;
  const selectVisible =
    meta.canSelectSameFill ||
    meta.canSelectSameStroke ||
    meta.canSelectSameType;
  if (!mutateVisible || !selectVisible) return null;
  return <ContextMenu.Separator />;
}
