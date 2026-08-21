import { describe, expect, it } from 'vitest';
import { createContourShadowRasters } from '@/shared/app-shell/components/work-surface-frame/contourShadowRaster';

async function readImage(url: string): Promise<ImageData> {
  const image = new Image();
  image.src = url;
  await image.decode();

  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

describe('work-surface contour shadow raster', () => {
  it('ends at the frame edge without clipping the tab shoulder rasters', async () => {
    const rasters = await createContourShadowRasters({
      tight: 'rgba(0, 0, 0, 0.08)',
      ambient: 'rgba(0, 0, 0, 0.04)',
      dpr: 1,
      tabHeight: 36,
      shoulderRadius: 10,
      topRadius: 10,
    });
    const [left, middle, right] = await Promise.all([
      readImage(rasters.spriteLeft),
      readImage(rasters.spriteMiddle),
      readImage(rasters.spriteRight),
    ]);

    expect(rasters.spriteHeight).toBe(rasters.spriteRise);
    expect([left.height, middle.height, right.height]).toEqual([60, 60, 60]);
    expect([left.width, middle.width, right.width]).toEqual([44, 8, 44]);
  });
});
