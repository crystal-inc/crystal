import type { ReactNode } from 'react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { Minus, Plus, Maximize2, X } from '@repo/ui-kit/icons';
import { PANEL_SURFACE_STYLE } from '@repo/ui-kit/containers/panelSurface';

export interface PreviewZoomControls {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
  fitted: boolean;
}

export function FilePreviewToolbar({
  kind,
  zoom,
  onClose,
  children,
}: {
  kind: string;
  zoom?: PreviewZoomControls;
  onClose(): void;
  children?: ReactNode;
}) {
  return (
    <div
      data-preview-content
      data-browser-overlay=''
      role='toolbar'
      aria-label={`${kind} preview controls`}
      style={PANEL_SURFACE_STYLE}
      className='absolute right-2 top-2 z-10 flex items-center gap-1 rounded-xl p-1'
    >
      {children}
      {zoom ? (
        <>
          <IconButton
            icon={Minus}
            ariaLabel='Zoom out'
            tooltip='Zoom out'
            onClick={zoom.zoomOut}
          />
          <IconButton
            icon={Plus}
            ariaLabel='Zoom in'
            tooltip='Zoom in'
            onClick={zoom.zoomIn}
          />
          <IconButton
            icon={Maximize2}
            ariaLabel={`Fit ${kind.toLowerCase()}`}
            tooltip={`Fit ${kind.toLowerCase()}`}
            disabled={zoom.fitted}
            onClick={zoom.fit}
          />
        </>
      ) : null}
      <IconButton
        icon={X}
        ariaLabel={`Close ${kind.toLowerCase()} preview`}
        tooltip='Close'
        onClick={onClose}
      />
    </div>
  );
}
