import { useId } from 'react';
import {
  ContourLayers,
  OutsideClip,
} from '@/shared/app-shell/components/work-surface-frame/ContourStroke';
import { createWorkSurfaceTabContourPath } from '@/shared/app-shell/components/work-surface-frame/contour';
import { usePageTabWorkSurfaceShape } from './PageTabWorkSurfaceBridge';

export function ConnectedPageTabSurface() {
  const clipId = useId();
  const shape = usePageTabWorkSurfaceShape();
  if (!shape) return null;

  const { width, height, shoulderRadius } = shape;
  const totalWidth = width + shoulderRadius * 2;
  const outline = createWorkSurfaceTabContourPath(shape);
  // Lap one pixel over the tray and cover its straight shadow beneath the tab.
  const fill = `${outline} V ${height + 1} H 0 Z`;
  return (
    <svg
      aria-hidden='true'
      data-page-tab-contour=''
      className='pointer-events-none absolute top-0 -z-10 overflow-visible'
      style={{
        left: -shoulderRadius,
        stroke: 'var(--app-work-surface-contour)',
      }}
      width={totalWidth}
      height={height + 1}
      fill='none'
    >
      <defs>
        <OutsideClip id={clipId} d={fill} />
      </defs>
      <path d={fill} fill='var(--page-tab-connected-bg)' stroke='none' />
      <g clipPath={`url(#${clipId})`}>
        <ContourLayers d={outline} />
      </g>
    </svg>
  );
}
