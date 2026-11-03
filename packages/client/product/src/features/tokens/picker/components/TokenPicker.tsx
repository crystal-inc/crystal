import { PANEL_SURFACE_STYLE } from '@repo/ui-kit/containers/panelSurface';
import { OverlayPortal, useOverlay } from '@repo/ui-kit/overlays';
import { TOKEN_PICKER_Z_INDEX } from '@/shared/overlays/stacking';
import { TokenPickerBody, type TokenPickerBodyProps } from './TokenPickerBody';

export interface TokenPickerProps extends TokenPickerBodyProps {
  readonly anchorRect: DOMRect;
  readonly triggerElement?: HTMLElement | null;
  readonly onClose: () => void;
}

/** The floating Token picker anchored to a field (spec §5.4). */
export function TokenPicker({
  anchorRect,
  triggerElement,
  onClose,
  ...body
}: TokenPickerProps) {
  const { nodeId, setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    anchor: anchorRect,
    trigger: triggerElement,
    placement: 'bottom-start',
    role: 'dialog',
  });

  return (
    <OverlayPortal nodeId={nodeId}>
      <div
        ref={setFloating}
        {...getFloatingProps({ 'aria-label': 'Token picker' })}
        className='w-[240px] rounded-[12px] p-1.5'
        style={{
          ...floatingStyles,
          ...PANEL_SURFACE_STYLE,
          zIndex: TOKEN_PICKER_Z_INDEX,
        }}
      >
        <TokenPickerBody {...body} />
      </div>
    </OverlayPortal>
  );
}
