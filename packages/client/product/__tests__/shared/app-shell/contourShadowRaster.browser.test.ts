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

function alphaColumn(
  image: ImageData,
  x: number,
  startY: number,
  endY: number,
): number[] {
  return Array.from({ length: endY - startY }, (_, offset) => {
    const y = startY + offset;
    return image.data[(y * image.width + x) * 4 + 3]!;
  });
}

describe('work-surface contour shadow raster', () => {
  it('keeps the tab shoulder shadow fading inside the frame', async () => {
    const rasters = await createContourShadowRasters({
      tight: 'rgba(0, 0, 0, 0.08)',
      ambient: 'rgba(0, 0, 0, 0.04)',
      dpr: 1,
      cornerRadius: 12,
      tabHeight: 36,
      shoulderRadius: 10,
      topRadius: 10,
    });
    const [left, middle, right] = await Promise.all([
      readImage(rasters.spriteLeft),
      readImage(rasters.spriteMiddle),
      readImage(rasters.spriteRight),
    ]);

    expect(rasters.spriteRise).toBe(60);
    expect(rasters.spriteHeight).toBe(84);
    expect([left.height, middle.height, right.height]).toEqual([84, 84, 84]);
    expect([left.width, middle.width, right.width]).toEqual([44, 8, 44]);
  });

  it("keeps the tab sprite's straight-edge shadow identical to the frame bands", async () => {
    const rasters = await createContourShadowRasters({
      tight: 'rgba(0, 0, 0, 0.08)',
      ambient: 'rgba(0, 0, 0, 0.04)',
      dpr: 1,
      cornerRadius: 12,
      tabHeight: 36,
      shoulderRadius: 10,
      topRadius: 10,
    });
    const [band, left, right] = await Promise.all([
      readImage(rasters.band),
      readImage(rasters.spriteLeft),
      readImage(rasters.spriteRight),
    ]);
    const bandAlpha = alphaColumn(
      band,
      Math.floor(band.width / 2),
      rasters.bleed,
      rasters.bleed + rasters.blurReach,
    );

    expect(
      alphaColumn(left, 0, rasters.spriteRise, rasters.spriteHeight),
    ).toEqual(bandAlpha);
    expect(
      alphaColumn(
        right,
        right.width - 1,
        rasters.spriteRise,
        rasters.spriteHeight,
      ),
    ).toEqual(bandAlpha);
  });
});

describe('work-surface contour shadow raster corner radius', () => {
  it('slices the rounded rect at the radius it was baked for', async () => {
    const input = {
      tight: 'rgba(0, 0, 0, 0.08)',
      ambient: 'rgba(0, 0, 0, 0.04)',
      dpr: 1,
      tabHeight: 36,
      shoulderRadius: 12,
      topRadius: 12,
    };
    const standard = await createContourShadowRasters({
      ...input,
      cornerRadius: 12,
    });
    const split = await createContourShadowRasters({
      ...input,
      cornerRadius: 18,
    });
    // The 9-slice cap is the corner plus the blur reach plus the bleed, so a
    // wider corner widens it by exactly the difference.
    expect(split.cap - standard.cap).toBe(6);
  });
});
