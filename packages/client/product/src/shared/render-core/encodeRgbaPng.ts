/** Browser primitives used to turn a full RGBA frame into PNG bytes. */
interface RgbaPngEncodingEnvironment {
  createImageData(data: Uint8ClampedArray, width: number, height: number): ImageData;
  OffscreenCanvas?: typeof OffscreenCanvas;
  document?: Pick<Document, 'createElement'>;
}

/**
 * Encode tightly-packed, top-left-origin RGBA pixels as a PNG without attaching
 * a canvas to the document. The optional environment keeps browser detection
 * local and lets non-browser tests provide the exact canvas primitives needed.
 */
export async function encodeRgbaPng(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  environment: RgbaPngEncodingEnvironment = browserEnvironment(),
): Promise<Uint8Array> {
  const imageData = environment.createImageData(data, width, height);
  const offscreen = environment.OffscreenCanvas;

  if (offscreen) {
    const canvas = new offscreen(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Failed to acquire a 2D canvas context for PNG encoding.');
    context.putImageData(imageData, 0, 0);
    return copyPngBytes(await canvas.convertToBlob({ type: 'image/png' }));
  }

  const canvas = environment.document?.createElement('canvas');
  if (!canvas) throw new Error('PNG encoding requires OffscreenCanvas or an HTML canvas.');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Failed to acquire a 2D canvas context for PNG encoding.');
  context.putImageData(imageData, 0, 0);
  return copyPngBytes(await htmlCanvasPngBlob(canvas));
}

function browserEnvironment(): RgbaPngEncodingEnvironment {
  return {
    createImageData: (data, width, height) => new ImageData(data, width, height),
    OffscreenCanvas: globalThis.OffscreenCanvas,
    document: globalThis.document,
  };
}

function htmlCanvasPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('HTML canvas failed to encode PNG bytes.'));
    }, 'image/png');
  });
}

async function copyPngBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer()).slice();
}
