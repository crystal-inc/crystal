import { use, useCallback, useLayoutEffect } from 'react';
import {
  useDismiss,
  useFloatingParentNodeId,
  type FloatingContext,
} from './floating';
import { OverlayInteractionsContext } from './OverlayProvider';
import { settleOverlayFocus } from './overlayInteractions';

export interface OverlayDismissOptions extends NonNullable<
  Parameters<typeof useDismiss>[1]
> {
  /** Defaults to outsidePress. False lets a nested canvas interaction through. */
  canvasPress?: boolean;
}

/** Shared dismissal lifecycle, composed with Floating UI's actual outside-press decision. */
export function useOverlayInteractions(
  context: FloatingContext,
  nodeId: string | undefined,
  { outsidePress = true, canvasPress, ...dismiss }: OverlayDismissOptions = {},
  managed = true,
) {
  const owner = use(OverlayInteractionsContext);
  const parentId = useFloatingParentNodeId();
  const { open, elements, onOpenChange } = context;
  const changeOpen = useCallback<FloatingContext['onOpenChange']>(
    (next, event, reason) => {
      if (!next && reason === 'outside-press' && managed) {
        if (owner && nodeId) owner.settleFocus(nodeId);
        else settleOverlayFocus(elements.floating);
      }
      onOpenChange(next, event, reason);
    },
    [managed, owner, nodeId, elements.floating, onOpenChange],
  );

  useLayoutEffect(() => {
    if (!open || !nodeId || !owner || !managed || dismiss.enabled === false)
      return;
    return owner.register({
      id: nodeId,
      parentId,
      surface: elements.floating,
      trigger: elements.domReference,
      canvasPress: canvasPress ?? outsidePress,
      canvasPassthrough: canvasPress === false,
      dismiss: (event) => changeOpen(false, event, 'outside-press'),
    });
  }, [
    open,
    nodeId,
    parentId,
    owner,
    managed,
    dismiss.enabled,
    elements.floating,
    elements.domReference,
    canvasPress,
    outsidePress,
    changeOpen,
  ]);

  return useDismiss(
    { ...context, onOpenChange: changeOpen },
    {
      ...dismiss,
      outsidePress:
        outsidePress === false
          ? false
          : (event: MouseEvent) => {
              if (nodeId && owner && !owner.allowsOutsidePress(nodeId))
                return false;
              return typeof outsidePress === 'function'
                ? outsidePress(event)
                : outsidePress;
            },
    },
  );
}
