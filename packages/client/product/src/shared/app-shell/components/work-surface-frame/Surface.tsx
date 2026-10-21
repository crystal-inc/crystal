import { useId, type CSSProperties, type ReactNode, type Ref } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_GUTTER,
} from '../../metrics';
import {
  createWorkSurfaceContourPath,
  type WorkSurfaceTopExtension,
} from './contour';
import { ContourShadowLayers } from './ContourShadowLayers';
import { useContourShadowRasters } from './contourShadowRaster';

interface WorkSurfaceFrameSurfaceProps {
  children: ReactNode;
  cornerRadius: number;
  className?: string;
  leftInset: number;
  surfaceRef?: Ref<HTMLDivElement>;
  topInset: number;
}

type WorkSurfaceFrameLayerProps = Pick<
  WorkSurfaceFrameSurfaceProps,
  'cornerRadius' | 'leftInset' | 'topInset'
>;

interface WorkSurfaceFrameShadowProps extends WorkSurfaceFrameLayerProps {
  inset: boolean;
  topExtension?: WorkSurfaceTopExtension | null;
}

function frameBounds({
  cornerRadius,
  leftInset,
  topInset,
}: WorkSurfaceFrameLayerProps): CSSProperties {
  return {
    position: 'absolute',
    top: topInset,
    left: leftInset,
    right: WORK_SURFACE_GUTTER,
    bottom: WORK_SURFACE_GUTTER,
    borderRadius: cornerRadius,
  };
}

export function WorkSurfaceFrameShadow({
  inset,
  topExtension,
  ...bounds
}: WorkSurfaceFrameShadowProps) {
  const filterId = useId();
  // Baked once per theme; null only while that first bake is in flight, during
  // which the live filter below still paints — so the first frame is correct
  // and the swap is invisible.
  const rasters = useContourShadowRasters(
    inset ? topExtension : null,
    bounds.cornerRadius,
  );

  if (inset && topExtension && rasters) {
    return (
      <ContourShadowLayers
        extension={topExtension}
        leftInset={bounds.leftInset}
        rasters={rasters}
        topInset={bounds.topInset}
      />
    );
  }

  if (inset && topExtension) {
    const { frameWidth, frameHeight, height } = topExtension;
    const contour = {
      frameWidth,
      frameHeight,
      leftInset: bounds.leftInset,
      topInset: bounds.topInset,
      rightInset: WORK_SURFACE_GUTTER,
      bottomInset: WORK_SURFACE_GUTTER,
      cornerRadius: bounds.cornerRadius,
    };
    const path = createWorkSurfaceContourPath({
      ...contour,
      extension: topExtension,
    });
    const viewport = topExtension.viewport;
    const flatPath = viewport ? createWorkSurfaceContourPath(contour) : null;
    const tabClipId = filterId + '-tab-mask';
    const frameClipId = filterId + '-frame-mask';

    const viewportWidth = viewport
      ? Math.max(1, viewport.right - viewport.left)
      : 1;
    const fadeStops = [
      { offset: 0, opacity: 0 },
      { offset: (viewport?.fadeLeft ?? 0) / viewportWidth, opacity: 1 },
      { offset: 1 - (viewport?.fadeRight ?? 0) / viewportWidth, opacity: 1 },
      { offset: 1, opacity: 0 },
    ];

    return (
      <svg
        aria-hidden='true'
        data-work-surface-frame-contour=''
        width={frameWidth}
        height={frameHeight + height}
        viewBox={`0 ${-height} ${frameWidth} ${frameHeight + height}`}
        style={{
          position: 'absolute',
          top: -height,
          left: 0,
          overflow: 'visible',
          pointerEvents: 'none',
          zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
        }}
      >
        <defs>
          {viewport ? (
            <>
              {[
                { id: tabClipId, inverse: false },
                { id: frameClipId, inverse: true },
              ].map(({ id, inverse }) => (
                <g key={id}>
                  <linearGradient
                    id={id + '-gradient'}
                    gradientUnits='userSpaceOnUse'
                    x1={viewport.left}
                    x2={viewport.right}
                    y1={0}
                    y2={0}
                  >
                    {fadeStops.map(({ offset, opacity }, index) => (
                      <stop
                        key={index}
                        offset={offset}
                        stopColor='#fff'
                        stopOpacity={inverse ? 1 - opacity : opacity}
                      />
                    ))}
                  </linearGradient>
                  <mask
                    id={id}
                    maskUnits='userSpaceOnUse'
                    x={0}
                    y={-height}
                    width={frameWidth}
                    height={frameHeight + height}
                    style={{ maskType: 'alpha' }}
                  >
                    <rect
                      x={0}
                      y={-height}
                      width={frameWidth}
                      height={frameHeight + height}
                      fill={'url(#' + id + '-gradient)'}
                    />
                  </mask>
                </g>
              ))}
            </>
          ) : null}
          <filter
            id={filterId}
            x='-20%'
            y='-20%'
            width='140%'
            height='140%'
            colorInterpolationFilters='sRGB'
          >
            <feGaussianBlur
              in='SourceAlpha'
              stdDeviation='1'
              result='tight-blur'
            />
            <feComposite
              in='SourceAlpha'
              in2='tight-blur'
              operator='arithmetic'
              k2='1'
              k3='-1'
              result='tight-inner'
            />
            <feFlood
              floodColor='var(--app-work-surface-shadow-tight)'
              result='tight-color'
            />
            <feComposite
              in='tight-color'
              in2='tight-inner'
              operator='in'
              result='tight-shadow'
            />
            <feGaussianBlur
              in='SourceAlpha'
              stdDeviation='8'
              result='ambient-blur'
            />
            <feComposite
              in='SourceAlpha'
              in2='ambient-blur'
              operator='arithmetic'
              k2='1'
              k3='-1'
              result='ambient-inner'
            />
            <feFlood
              floodColor='var(--app-work-surface-shadow-ambient)'
              result='ambient-color'
            />
            <feComposite
              in='ambient-color'
              in2='ambient-inner'
              operator='in'
              result='ambient-shadow'
            />
            <feMerge>
              <feMergeNode in='ambient-shadow' />
              <feMergeNode in='tight-shadow' />
            </feMerge>
          </filter>
        </defs>
        {flatPath ? (
          <g mask={'url(#' + frameClipId + ')'}>
            <path d={flatPath} fill='#000' filter={'url(#' + filterId + ')'} />
          </g>
        ) : null}
        <g mask={viewport ? 'url(#' + tabClipId + ')' : undefined}>
          <path
            data-work-surface-contour-path=''
            d={path}
            fill='#000'
            filter={`url(#${filterId})`}
          />
        </g>
      </svg>
    );
  }

  return (
    <div
      aria-hidden='true'
      data-work-surface-frame-shadow=''
      style={{
        ...frameBounds(bounds),
        boxShadow: inset
          ? 'var(--app-work-surface-inset-shadow)'
          : 'var(--app-surface-shadow)',
        pointerEvents: 'none',
        zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
      }}
    />
  );
}

export function WorkSurfaceFrameSurface({
  children,
  className,
  cornerRadius,
  leftInset,
  surfaceRef,
  topInset,
}: WorkSurfaceFrameSurfaceProps) {
  return (
    <div
      ref={surfaceRef}
      data-work-surface-frame-surface=''
      className={cn(
        'absolute flex min-h-0 min-w-0 overflow-hidden pointer-events-none',
        className,
      )}
      style={{
        ...frameBounds({ cornerRadius, leftInset, topInset }),
        display: 'flex',
        minWidth: 0,
        minHeight: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
    >
      {children}
    </div>
  );
}
