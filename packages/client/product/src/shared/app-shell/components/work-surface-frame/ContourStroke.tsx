import { useId } from 'react';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_GUTTER,
} from '../../metrics';
import {
  createWorkSurfaceContourPath,
  type WorkSurfaceTopExtension,
} from './contour';

/**
 * The shadow as three strokes of one path, widest and faintest first, clipped
 * to the OUTSIDE of the outline: a soft falloff of about 3.5px onto the shell,
 * darkest at the edge, and nothing on the white card itself — the card's edge
 * stays clean, as in Chrome or Dia. No filter is needed for the softness.
 */
const STROKE_LAYERS = [
  { width: 7, opacity: 0.25 },
  { width: 4, opacity: 0.5 },
  { width: 2, opacity: 1 },
] as const;
/** Far enough past any frame that "outside the outline" is everything else. */
const OUTSIDE = 100000;
/** How far the widest stroke reaches past the path, for the mask region. */
const STROKE_REACH = STROKE_LAYERS[0].width / 2;

/**
 * The strip window as gradient stops across the WHOLE mask region: opaque
 * inside the window, clear outside, ramping over each fade.
 *
 * The gradient spans the region rather than the window on purpose. Spanned
 * over the window, a fade of 0 puts two stops on each END offset, and WebKit
 * pads past a doubled end stop with the wrong one — which once hid the
 * frame's edge left of the strip and leaked the tab's outline right of it.
 * Here the window's edges are always interior stops, where a doubled offset
 * is an unambiguous hard edge, and both ends are plainly "outside".
 */
export function windowStops(
  viewport: NonNullable<WorkSurfaceTopExtension['viewport']>,
  regionX: number,
  regionWidth: number,
): { offset: number; opacity: number }[] {
  const at = (x: number) =>
    Math.min(1, Math.max(0, (x - regionX) / regionWidth));
  const left = at(viewport.left);
  const right = Math.max(left, at(viewport.right));
  const leftIn = Math.min(right, at(viewport.left + (viewport.fadeLeft ?? 0)));
  const rightIn = Math.max(
    leftIn,
    at(viewport.right - (viewport.fadeRight ?? 0)),
  );
  return [
    { offset: 0, opacity: 0 },
    { offset: left, opacity: 0 },
    { offset: leftIn, opacity: 1 },
    { offset: rightIn, opacity: 1 },
    { offset: right, opacity: 0 },
    { offset: 1, opacity: 0 },
  ];
}

interface ContourStrokeProps {
  extension: WorkSurfaceTopExtension;
  cornerRadius: number;
  leftInset: number;
  topInset: number;
}

/**
 * The outline of a frame connected to a tab: one hairline along the union of
 * the frame's rounded rect and the tab, so the white card and its tab read as
 * one shape against the shell. Depth comes from that tone difference; this
 * line only sharpens the edge.
 *
 * A plain SVG stroke. No filter — an SVG filter is what WebKit re-rasterizes
 * in software on every layout — so moving or resizing the frame only redraws
 * a path.
 *
 * When the tab strip clips the tab, the tab's outline is shown only within the
 * strip's visible window (fading where the strip fades) and the frame's own
 * straight top edge takes over outside it.
 */
export function ContourStroke({
  extension,
  cornerRadius,
  leftInset,
  topInset,
}: ContourStrokeProps) {
  const id = useId();
  const { frameWidth, frameHeight, height, viewport } = extension;
  const contour = {
    frameWidth,
    frameHeight,
    leftInset,
    topInset,
    rightInset: WORK_SURFACE_GUTTER,
    bottomInset: WORK_SURFACE_GUTTER,
    cornerRadius,
  };
  const tabPath = createWorkSurfaceContourPath({ ...contour, extension });
  const flatPath = viewport ? createWorkSurfaceContourPath(contour) : null;
  const top = topInset - height;
  // The strokes straddle the path, so a mask region that ended at the path's
  // own extent would cut off their outer half — along the tab's top edge, for
  // one. The region reaches past the widest of them on every side.
  const regionX = -STROKE_REACH;
  const regionY = top - STROKE_REACH;
  const regionWidth = frameWidth + STROKE_REACH * 2;
  const regionHeight = frameHeight - top + STROKE_REACH * 2;
  const tabMask = `${id}-tab`;
  const flatMask = `${id}-flat`;
  const tabOutside = `${id}-tab-outside`;
  const flatOutside = `${id}-flat-outside`;

  const windowMask = (maskId: string, inverse: boolean) => {
    if (!viewport) return null;
    const stops = windowStops(viewport, regionX, regionWidth);
    return (
      <mask
        id={maskId}
        maskUnits='userSpaceOnUse'
        x={regionX}
        y={regionY}
        width={regionWidth}
        height={regionHeight}
        style={{ maskType: 'alpha' }}
      >
        <linearGradient
          id={`${maskId}-gradient`}
          gradientUnits='userSpaceOnUse'
          x1={regionX}
          x2={regionX + regionWidth}
          y1={0}
          y2={0}
        >
          {stops.map(({ offset, opacity }, index) => (
            <stop
              key={index}
              offset={offset}
              stopColor='#fff'
              stopOpacity={inverse ? 1 - opacity : opacity}
            />
          ))}
        </linearGradient>
        <rect
          x={regionX}
          y={regionY}
          width={regionWidth}
          height={regionHeight}
          fill={`url(#${maskId}-gradient)`}
          stroke='none'
        />
      </mask>
    );
  };

  return (
    <svg
      aria-hidden='true'
      data-work-surface-frame-contour=''
      width={frameWidth}
      height={frameHeight - top}
      viewBox={`0 ${top} ${frameWidth} ${frameHeight - top}`}
      fill='none'
      style={{
        position: 'absolute',
        top,
        left: 0,
        overflow: 'visible',
        pointerEvents: 'none',
        zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
        stroke: 'var(--app-work-surface-contour)',
      }}
    >
      <defs>
        <OutsideClip id={tabOutside} d={tabPath} />
        {flatPath ? <OutsideClip id={flatOutside} d={flatPath} /> : null}
        {windowMask(tabMask, false)}
        {windowMask(flatMask, true)}
      </defs>
      {flatPath ? (
        <g mask={`url(#${flatMask})`} clipPath={`url(#${flatOutside})`}>
          <ContourLayers d={flatPath} />
        </g>
      ) : null}
      <g
        data-work-surface-contour-path=''
        mask={viewport ? `url(#${tabMask})` : undefined}
        clipPath={`url(#${tabOutside})`}
      >
        <ContourLayers d={tabPath} />
      </g>
    </svg>
  );
}

export function ContourLayers({ d }: { d: string }) {
  return STROKE_LAYERS.map(({ width, opacity }) => (
    <path key={width} d={d} strokeWidth={width} strokeOpacity={opacity} />
  ));
}

/** Everything except the inside of `d`: the shell the shadow may fall on. */
export function OutsideClip({ id, d }: { id: string; d: string }) {
  return (
    <clipPath id={id}>
      <path
        d={`M ${-OUTSIDE} ${-OUTSIDE} H ${OUTSIDE} V ${OUTSIDE} H ${-OUTSIDE} Z ${d}`}
        clipRule='evenodd'
      />
    </clipPath>
  );
}
