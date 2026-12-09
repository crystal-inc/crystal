import { createNode } from '@repo/engine/nodes';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createSceneRasterizer } from '@repo/renderer';
import { createDetachedRenderCoreHost } from '../../src/host/detached-renderer/createDetachedRenderCoreHost.web';

const WIDTH = 18;
const HEIGHT = 10;
const IMAGE_ID = 'a'.repeat(40);

async function canvasPngBytes(
  width: number,
  height: number,
  color: string,
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Probe PNG generator has no 2D context.');
  context.fillStyle = color;
  context.fillRect(0, 0, width, height);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => {
      if (value) resolve(value);
      else reject(new Error('Probe PNG generator returned null.'));
    }, 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

function pixelAt(
  pixels: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
): readonly number[] {
  const offset = (y * width + x) * 4;
  return Object.freeze(Array.from(pixels.slice(offset, offset + 4)));
}

async function inspectPng(bytes: Uint8Array) {
  const bitmap = await createImageBitmap(
    new Blob([new Uint8Array(bytes)], {
      type: 'image/png',
    }),
  );
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', {
      alpha: true,
      colorSpace: 'srgb',
      willReadFrequently: true,
    });
    if (!context) throw new Error('Probe output decoder has no 2D context.');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    return Object.freeze({
      red: pixelAt(pixels, bitmap.width, 3, 3),
      green: pixelAt(pixels, bitmap.width, 11, 3),
      exterior: pixelAt(pixels, bitmap.width, 0, 0),
    });
  } finally {
    bitmap.close();
  }
}

function sameIdentities(
  left: readonly HTMLCanvasElement[],
  right: readonly HTMLCanvasElement[],
): boolean {
  return (
    left.length === right.length &&
    left.every((canvas, index) => canvas === right[index])
  );
}

export async function runDetachedRendererRealWasmProbe() {
  const greenPng = await canvasPngBytes(2, 2, '#00ff00');
  const graph = createStandaloneSceneGraph();
  const red = createNode('rect', {
    transform: { x: 2, y: 2, width: 4, height: 4, rotation: 0 },
    fills: {
      fills: [
        {
          paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  red.id = 'red-root';
  red.name = 'red-root';
  const green = createNode('image', {
    transform: { x: 10, y: 2, width: 4, height: 4, rotation: 0 },
    image: { src: IMAGE_ID, fit: 'fill' },
  });
  green.id = 'green-root';
  green.name = 'green-root';
  graph.addNode(red);
  graph.addNode(green);
  const rootIds = Object.freeze([red.id, green.id]);
  const snapshot = encodeNativeSceneSnapshot(graph, rootIds);
  const resources = createNativeSceneResourceBundle({
    schemaVersion: 1,
    fonts: [],
    images: [
      {
        id: IMAGE_ID,
        mimeType: 'image/png',
        width: 2,
        height: 2,
        bytes: Array.from(greenPng),
      },
    ],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  graph.destroy();
  const request = Object.freeze({
    materialization: Object.freeze({
      snapshot,
      resources,
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    }),
    selection: Object.freeze({ rootIds }),
    viewport: Object.freeze({
      width: WIDTH,
      height: HEIGHT,
      scale: 1,
      contentsOnly: true,
      background: Object.freeze({ kind: 'transparent' as const }),
      maxOutputBytes: 1_000_000,
    }),
    timeoutMs: 30_000,
  });

  const sentinel = document.createElement('canvas');
  sentinel.width = 3;
  sentinel.height = 2;
  const sentinelContext = sentinel.getContext('2d', {
    willReadFrequently: true,
  });
  if (!sentinelContext) throw new Error('Probe sentinel has no 2D context.');
  sentinelContext.fillStyle = '#123456';
  sentinelContext.fillRect(0, 0, sentinel.width, sentinel.height);
  document.body.appendChild(sentinel);
  const sentinelDimensionsBefore = [sentinel.width, sentinel.height] as const;
  const sentinelPixelBefore = Object.freeze(
    Array.from(sentinelContext.getImageData(1, 1, 1, 1).data),
  );
  const connectedBefore = Array.from(document.querySelectorAll('canvas'));

  const created: HTMLCanvasElement[] = [];
  const connectedCanvasCountsDuring: number[] = [];
  const disconnectedAtCreation: boolean[] = [];
  const originalCreateElement = Document.prototype.createElement;
  Document.prototype.createElement = function (
    qualifiedName: string,
    options?: ElementCreationOptions,
  ): HTMLElement {
    const element = originalCreateElement.call(this, qualifiedName, options);
    if (qualifiedName.toLowerCase() === 'canvas') {
      const canvas = element as HTMLCanvasElement;
      created.push(canvas);
      disconnectedAtCreation.push(!canvas.isConnected);
      connectedCanvasCountsDuring.push(
        document.querySelectorAll('canvas').length,
      );
    }
    return element;
  } as typeof Document.prototype.createElement;

  try {
    const rasterizer = createSceneRasterizer(createDetachedRenderCoreHost());
    const runOnce = async () => {
      const result = await rasterizer.rasterize(request);
      if (!result.ok) {
        throw new Error(
          `Real detached rasterization failed: ${JSON.stringify(result.failures)}`,
        );
      }
      return Object.freeze({
        ok: true,
        pngBytes: Object.freeze(Array.from(result.artifact.pngBytes)),
        width: result.artifact.width,
        height: result.artifact.height,
        renderer: result.artifact.renderer,
        pixels: await inspectPng(result.artifact.pngBytes),
      });
    };

    const firstStart = created.length;
    const first = await runOnce();
    const firstLoader = created[firstStart];
    const secondStart = created.length;
    const second = await runOnce();
    const secondLoader = created[secondStart];
    const connectedAfter = Array.from(document.querySelectorAll('canvas'));
    const evidence = Object.freeze({
      runs: Object.freeze([first, second]),
      loaderCanvasesDistinct: Boolean(
        firstLoader && secondLoader && firstLoader !== secondLoader,
      ),
      createdCanvasCount: created.length,
      everyCreatedCanvasDisconnected:
        disconnectedAtCreation.every(Boolean) &&
        created.every((canvas) => !canvas.isConnected),
      connectedCanvasIdentityUnchanged: sameIdentities(
        connectedBefore,
        connectedAfter,
      ),
      connectedCanvasCountsDuring: Object.freeze([
        ...connectedCanvasCountsDuring,
      ]),
      connectedCanvasCountBefore: connectedBefore.length,
      connectedCanvasCountAfter: connectedAfter.length,
      sentinel: Object.freeze({
        dimensionsBefore: sentinelDimensionsBefore,
        dimensionsAfter: [sentinel.width, sentinel.height] as const,
        pixelBefore: sentinelPixelBefore,
        pixelAfter: Object.freeze(
          Array.from(sentinelContext.getImageData(1, 1, 1, 1).data),
        ),
      }),
    });
    return evidence;
  } finally {
    Document.prototype.createElement = originalCreateElement;
    sentinel.remove();
  }
}
