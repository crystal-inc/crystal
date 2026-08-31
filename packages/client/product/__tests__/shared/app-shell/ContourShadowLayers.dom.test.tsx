import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ContourShadowLayers } from '@/shared/app-shell/components/work-surface-frame/ContourShadowLayers';
import type { ContourShadowRasters } from '@/shared/app-shell/components/work-surface-frame/contourShadowRaster';

afterEach(cleanup);

const rasters: ContourShadowRasters = {
  rect: 'data:image/png;base64,rect',
  band: 'data:image/png;base64,band',
  spriteLeft: 'data:image/png;base64,sprite-left',
  spriteMiddle: 'data:image/png;base64,sprite-middle',
  spriteRight: 'data:image/png;base64,sprite-right',
  cap: 38,
  bleed: 4,
  spriteCap: 44,
  spriteRise: 60,
  spriteHeight: 84,
  blurReach: 24,
  dpr: 2,
};

describe('ContourShadowLayers', () => {
  it('expands for raster bleed and joins the tab sprite on physical pixels', () => {
    const { container } = render(
      <ContourShadowLayers
        extension={{
          frameWidth: 900,
          frameHeight: 600,
          left: 220.234,
          width: 118,
          height: 36,
          shoulderRadius: 10,
          topRadius: 10,
        }}
        leftInset={6}
        rasters={rasters}
        topInset={0}
      />,
    );

    const rect = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-contour="rect"]',
    );
    const leftBand = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-contour="band-left"]',
    );
    const rightBand = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-contour="band-right"]',
    );
    const tab = container.querySelector<HTMLElement>(
      '[data-work-surface-frame-contour="tab"]',
    );

    expect(rect?.style.left).toBe('2px');
    expect(rect?.style.right).toBe('2px');
    expect(rect?.style.top).toBe('-4px');
    expect(rect?.style.bottom).toBe('2px');
    expect(leftBand?.style.top).toBe('-4px');
    expect(leftBand?.style.transform).toBe('translateX(40px) scaleX(146)');
    expect(rightBand?.style.top).toBe('-4px');
    expect(rightBand?.style.transform).toBe('translateX(372px) scaleX(488)');
    expect(tab?.style.width).toBe('186px');
    expect(tab?.style.transform).toBe('translateX(186px)');
    expect(tab?.style.borderImageSource).toBe('');
    expect(
      tab?.querySelector<HTMLElement>(
        '[data-work-surface-frame-contour-tab-part="left"]',
      )?.style.backgroundImage,
    ).toContain('sprite-left');
    expect(
      tab?.querySelector<HTMLElement>(
        '[data-work-surface-frame-contour-tab-part="middle"]',
      )?.style.backgroundImage,
    ).toContain('sprite-middle');
    expect(
      tab?.querySelector<HTMLElement>(
        '[data-work-surface-frame-contour-tab-part="right"]',
      )?.style.backgroundImage,
    ).toContain('sprite-right');
  });
});
