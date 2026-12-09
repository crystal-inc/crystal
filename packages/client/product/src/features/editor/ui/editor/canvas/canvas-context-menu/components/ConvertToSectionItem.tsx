import { ContextMenu } from '@repo/ui-kit/overlays';
import { useCanvasContextMenu } from '../context/CanvasContextMenuContext';

/** "Convert to section" item — rendered when every selected node is a
 *  frame and every conversion is parent-legal. */
export function ConvertToSectionItem() {
  const { actions, meta } = useCanvasContextMenu();
  if (!meta.canConvertToSection) return null;
  return (
    <ContextMenu.Item onSelect={actions.convertToSection}>
      Convert to section
    </ContextMenu.Item>
  );
}
