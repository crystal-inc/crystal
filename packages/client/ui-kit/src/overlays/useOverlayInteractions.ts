import { use, useLayoutEffect } from 'react';
import { useFloatingParentNodeId, type FloatingContext } from './floating';
import { OverlayInteractionsContext } from './OverlayProvider';

export interface OverlayDismissOptions {
  escapeKey?: boolean;
  outsidePress?: boolean | ((event: MouseEvent) => boolean);
  /** Defaults to outsidePress. False lets a nested canvas interaction through. */
  canvasPress?: boolean;
}

/** Shares ownership with overlays that also need navigation/hover interactions. */
export function useOverlayInteractions(
  context: FloatingContext,
  nodeId: string | undefined,
  { outsidePress = true, canvasPress }: OverlayDismissOptions = {},
  enabled = true,
) {
  const owner = use(OverlayInteractionsContext);
  const parentId = useFloatingParentNodeId();
  const { open, elements, onOpenChange } = context;
  useLayoutEffect(() => {
    if (!open || !nodeId || !owner || !enabled) return;
    return owner.register({
      id: nodeId,
      parentId,
      surface: elements.floating,
      trigger: elements.domReference,
      canvasPress: canvasPress ?? outsidePress,
      canvasPassthrough: canvasPress === false,
      dismiss: () => onOpenChange(false),
    });
  }, [
    open,
    nodeId,
    parentId,
    owner,
    enabled,
    elements.floating,
    elements.domReference,
    canvasPress,
    outsidePress,
    onOpenChange,
  ]);

  return outsidePress === false
    ? false
    : (event: MouseEvent) => {
        if (nodeId && owner && !owner.allowsOutsidePress(nodeId)) return false;
        return typeof outsidePress === 'function'
          ? outsidePress(event)
          : outsidePress;
      };
}
