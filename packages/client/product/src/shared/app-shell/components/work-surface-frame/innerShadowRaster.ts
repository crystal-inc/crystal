export interface InnerShadowColor {
  /** sRGB channel in the 0..255 range. */
  red: number;
  /** sRGB channel in the 0..255 range. */
  green: number;
  /** sRGB channel in the 0..255 range. */
  blue: number;
  /** Opacity in the 0..1 range. */
  alpha: number;
}

export interface InnerShadowLayer {
  color: InnerShadowColor;
  /** Gaussian standard deviation in device pixels. */
  sigma: number;
}

/**
 * Turns a source-alpha mask into the same kind of inner shadow used by the old
 * SVG graph: `SourceAlpha - GaussianBlur(SourceAlpha)`, clipped to the source.
 *
 * This is deliberately renderer-independent. WKWebView can display ordinary
 * canvas pixels reliably, but its SVG-filter-to-image path produces a nearly
 * transparent result. Keeping the blur arithmetic here makes the small cached
 * rasters identical no matter which browser generated them.
 */
export function createInnerShadowPixels(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
  layers: readonly InnerShadowLayer[],
): Uint8ClampedArray {
  if (width <= 0 || height <= 0 || mask.length !== width * height) {
    throw new Error('Invalid inner-shadow raster dimensions');
  }

  const source = Float32Array.from(mask, (alpha) => alpha / 255);
  const outputAlpha = new Float32Array(mask.length);
  const outputRed = new Float32Array(mask.length);
  const outputGreen = new Float32Array(mask.length);
  const outputBlue = new Float32Array(mask.length);

  for (const { color, sigma } of layers) {
    if (!(sigma > 0) || color.alpha <= 0) continue;
    const blurred = gaussianBlur(source, width, height, sigma);
    const colorAlpha = clamp01(color.alpha);
    const red = clampByte(color.red) / 255;
    const green = clampByte(color.green) / 255;
    const blue = clampByte(color.blue) / 255;

    for (let index = 0; index < source.length; index += 1) {
      const layerAlpha =
        Math.max(0, source[index]! - blurred[index]!) * colorAlpha;
      if (layerAlpha === 0) continue;

      const retained = 1 - layerAlpha;
      outputRed[index] = red * layerAlpha + outputRed[index]! * retained;
      outputGreen[index] = green * layerAlpha + outputGreen[index]! * retained;
      outputBlue[index] = blue * layerAlpha + outputBlue[index]! * retained;
      outputAlpha[index] = layerAlpha + outputAlpha[index]! * retained;
    }
  }

  const pixels = new Uint8ClampedArray(mask.length * 4);
  for (let index = 0; index < mask.length; index += 1) {
    const alpha = outputAlpha[index]!;
    const offset = index * 4;
    if (alpha > 0) {
      pixels[offset] = Math.round((outputRed[index]! / alpha) * 255);
      pixels[offset + 1] = Math.round((outputGreen[index]! / alpha) * 255);
      pixels[offset + 2] = Math.round((outputBlue[index]! / alpha) * 255);
      pixels[offset + 3] = Math.min(mask[index]!, Math.round(alpha * 255));
    }
  }
  return pixels;
}

function gaussianBlur(
  source: Float32Array,
  width: number,
  height: number,
  sigma: number,
): Float32Array {
  const kernel = gaussianKernel(sigma);
  const radius = (kernel.length - 1) / 2;
  const horizontal = new Float32Array(source.length);
  const output = new Float32Array(source.length);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        const sampleX = x + offset;
        if (sampleX >= 0 && sampleX < width) {
          sum += source[row + sampleX]! * kernel[offset + radius]!;
        }
      }
      horizontal[row + x] = sum;
    }
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        const sampleY = y + offset;
        if (sampleY >= 0 && sampleY < height) {
          sum += horizontal[sampleY * width + x]! * kernel[offset + radius]!;
        }
      }
      output[y * width + x] = sum;
    }
  }

  return output;
}

function gaussianKernel(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  const denominator = 2 * sigma * sigma;
  let total = 0;
  for (let offset = -radius; offset <= radius; offset += 1) {
    const weight = Math.exp(-(offset * offset) / denominator);
    kernel[offset + radius] = weight;
    total += weight;
  }
  for (let index = 0; index < kernel.length; index += 1) {
    kernel[index] /= total;
  }
  return kernel;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, value));
}
