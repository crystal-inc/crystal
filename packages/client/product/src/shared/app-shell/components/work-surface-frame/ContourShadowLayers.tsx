import type { CSSProperties } from 'react';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_GUTTER,
} from '../../metrics';
import type { WorkSurfaceTopExtension } from './contour';
import type { ContourShadowRasters } from './contourShadowRaster';

interface ContourShadowLayersProps {
  extension: WorkSurfaceTopExtension;
  leftInset: number;
  rasters: ContourShadowRasters;
  topInset: number;
}

/**
 * The contour's inner shadow, drawn from pre-rasterized pieces.
 *
 * Four layers stand in for one filtered SVG. Everything that changes while a
 * panel or a tab is dragged changes only a `transform` or a `width`, so nothing
 * here re-rasterizes — which is the entire point, since WebKit rebuilds an SVG
 * filter from scratch on any layout of the element carrying it.
 *
 * See `contourShadowRaster.ts` for why the split is exact rather than an
 * approximation, why the 9-slice deliberately carries no top edge, and why
 * the tab uses three ordinary bitmap layers instead of WebKit's `border-image`.
 */
export function ContourShadowLayers({
  extension,
  leftInset,
  rasters,
  topInset,
}: ContourShadowLayersProps) {
  const { cap, spriteCap, spriteRise, spriteHeight, blurReach, bleed, dpr } =
    rasters;

  // Everything is expressed in the frame element's own coordinates, the same
  // space the contour path is authored in.
  const contourLeft = leftInset;
  const contourRight = extension.frameWidth - WORK_SURFACE_GUTTER;

  // The sprite reaches `blurReach + shoulderRadius` past each side of the tab:
  // far enough that its own cut edges land where the shadow has already faded,
  // so the hard join with the bands is invisible.
  const spriteOverhang = blurReach + extension.shoulderRadius;
  // The sprite and bands are separate composited layers. Give their shared
  // boundaries the exact same physical-pixel coordinates; otherwise WebKit
  // resamples each fractional edge independently and exposes a one-pixel seam.
  const snapToRasterPixel = (value: number) => Math.round(value * dpr) / dpr;
  const spriteLeft = snapToRasterPixel(extension.left - spriteOverhang);
  const spriteRight = snapToRasterPixel(
    extension.left + extension.width + spriteOverhang,
  );
  const spriteWidth = spriteRight - spriteLeft;

  const bandLeftStart = contourLeft - bleed + cap;
  // The straight top-edge bands meet the tab exactly where its shoulder arcs
  // rejoin the frame. The sprite still overhangs those joins by a full blur
  // reach, but that overhang is transparent below the frame's top edge.
  const bandLeftEnd = snapToRasterPixel(
    extension.left - extension.shoulderRadius,
  );
  const bandLeftWidth = Math.max(0, bandLeftEnd - bandLeftStart);
  const bandRightStart = snapToRasterPixel(
    extension.left + extension.width + extension.shoulderRadius,
  );
  const bandRightWidth = Math.max(
    0,
    contourRight + bleed - cap - bandRightStart,
  );

  const band = (start: number, width: number): CSSProperties => ({
    position: 'absolute',
    left: 0,
    top: topInset - bleed,
    width: 1,
    height: cap,
    // A one-pixel column of the top edge, stretched. The edge is uniform along
    // its length, so this repeats pixels rather than resampling them.
    backgroundImage: `url(${rasters.band})`,
    backgroundSize: `${cap * 2 + 8}px ${cap * 2 + 8}px`,
    backgroundPosition: `${-(cap + 4)}px 0`,
    transformOrigin: 'left top',
    transform: `translateX(${start}px) scaleX(${width})`,
    pointerEvents: 'none',
    zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
  });

  return (
    <>
      <div
        aria-hidden='true'
        data-work-surface-frame-contour='rect'
        style={{
          position: 'absolute',
          top: topInset - bleed,
          left: leftInset - bleed,
          right: WORK_SURFACE_GUTTER - bleed,
          bottom: WORK_SURFACE_GUTTER - bleed,
          boxSizing: 'border-box',
          borderStyle: 'solid',
          borderColor: 'transparent',
          borderWidth: cap,
          borderImageSource: `url(${rasters.rect})`,
          borderImageSlice: `${cap * dpr} fill`,
          borderImageRepeat: 'stretch',
          pointerEvents: 'none',
          zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
        }}
      />
      <div
        aria-hidden='true'
        data-work-surface-frame-contour='band-left'
        style={band(bandLeftStart, bandLeftWidth)}
      />
      <div
        aria-hidden='true'
        data-work-surface-frame-contour='band-right'
        style={band(bandRightStart, bandRightWidth)}
      />
      <div
        aria-hidden='true'
        data-work-surface-frame-contour='tab'
        style={{
          position: 'absolute',
          left: 0,
          top: topInset - spriteRise,
          width: spriteWidth,
          height: spriteHeight,
          // Movement is a transform so a tab drag never relayouts this element.
          transform: `translateX(${spriteLeft}px)`,
          willChange: 'transform',
          pointerEvents: 'none',
          zIndex: APP_SHELL_FOREGROUND_Z_INDEX + 1,
        }}
      >
        <div
          data-work-surface-frame-contour-tab-part='left'
          style={{
            position: 'absolute',
            inset: `0 auto 0 0`,
            width: spriteCap,
            backgroundImage: `url(${rasters.spriteLeft})`,
            backgroundSize: '100% 100%',
          }}
        />
        <div
          data-work-surface-frame-contour-tab-part='middle'
          style={{
            position: 'absolute',
            inset: `0 ${spriteCap}px`,
            backgroundImage: `url(${rasters.spriteMiddle})`,
            backgroundSize: '100% 100%',
          }}
        />
        <div
          data-work-surface-frame-contour-tab-part='right'
          style={{
            position: 'absolute',
            inset: `0 0 0 auto`,
            width: spriteCap,
            backgroundImage: `url(${rasters.spriteRight})`,
            backgroundSize: '100% 100%',
          }}
        />
      </div>
    </>
  );
}
