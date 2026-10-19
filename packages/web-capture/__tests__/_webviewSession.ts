import type { Page } from 'playwright';
import type { NativeInvoke, RegionRaster } from '../src/hosts/webview';

/** Half a point of the page's fractional layout, as native's `SNAPSHOT_SLACK`. */
export const SNAPSHOT_SLACK = 0.5;

/**
 * Native's capture-session commands (`capture_session.rs`), answered from a Playwright WebKit
 * page: `evaluate` runs `evaluate_body`, `fetch` reads with the page's cookies, and `snapshot`
 * photographs a document rect from the viewport at the page's CURRENT scroll — it never scrolls —
 * answering `''` unless the rect lies wholly inside the viewport. The web view draws no
 * background, so the grab keeps the page's transparency.
 */
export function captureSessionInvoke(page: Page): NativeInvoke {
  return async (command, args = {}) => {
    switch (command) {
      case 'capture_session_evaluate': {
        const { source, argJson } = args as { source: string; argJson: string };
        return page.evaluate(
          `(async (argJson) => JSON.stringify(await (${source})(JSON.parse(argJson))) ?? 'null')(${JSON.stringify(argJson)})`,
        );
      }
      case 'capture_session_fetch': {
        try {
          const response = await page.context().request.get(args.url as string);
          if (!response.ok()) return '';
          const type =
            response.headers()['content-type'] ?? 'application/octet-stream';
          return `data:${type};base64,${(await response.body()).toString('base64')}`;
        } catch {
          return '';
        }
      }
      case 'capture_session_snapshot': {
        const rect = args.rect as {
          x: number;
          y: number;
          width: number;
          height: number;
        };
        const [scrollX, scrollY] = await page.evaluate(() => [
          window.scrollX,
          window.scrollY,
        ]);
        const view = page.viewportSize()!;
        const clip = {
          x: rect.x - scrollX!,
          y: rect.y - scrollY!,
          width: rect.width,
          height: rect.height,
        };
        const inside =
          clip.x >= -SNAPSHOT_SLACK &&
          clip.y >= -SNAPSHOT_SLACK &&
          clip.x + clip.width <= view.width + SNAPSHOT_SLACK &&
          clip.y + clip.height <= view.height + SNAPSHOT_SLACK;
        if (!inside || !(clip.width > 0 && clip.height > 0)) return '';
        const png = await page.screenshot({
          clip,
          type: 'png',
          omitBackground: true,
        });
        return `data:image/png;base64,${png.toString('base64')}`;
      }
      default:
        throw new Error(`unexpected native command ${command}`);
    }
  };
}

/** PNG size from its IHDR. */
export function pngSize(dataUrl: string): { width: number; height: number } {
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/**
 * `RegionRaster` for Node: sizes from the PNG header, composition on an OffscreenCanvas in
 * `scratch`, a page that is not the one being captured.
 */
export function scratchPageRaster(scratch: Page): RegionRaster {
  return {
    size: async (dataUrl) => pngSize(dataUrl),
    compose: (width, height, tiles) =>
      scratch.evaluate(
        async ([w, h, list]) => {
          const canvas = new OffscreenCanvas(w, h);
          const context = canvas.getContext('2d')!;
          for (const tile of list) {
            const bitmap = await createImageBitmap(
              await (await fetch(tile.dataUrl)).blob(),
            );
            context.drawImage(bitmap, tile.x, tile.y);
            bitmap.close();
          }
          const blob = await canvas.convertToBlob({ type: 'image/png' });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binary = '';
          for (let at = 0; at < bytes.length; at += 0x8000)
            binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
          return `data:image/png;base64,${btoa(binary)}`;
        },
        [width, height, tiles] as const,
      ),
  };
}

/** RGBA of a PNG data URL, decoded in `scratch`; read with `(x, y)` in its own pixels. */
export async function pngPixels(
  scratch: Page,
  dataUrl: string,
): Promise<{
  width: number;
  height: number;
  at: (x: number, y: number) => [number, number, number, number];
}> {
  const { width, height, data } = await scratch.evaluate(async (url) => {
    const bitmap = await createImageBitmap(await (await fetch(url)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    return {
      width: bitmap.width,
      height: bitmap.height,
      data: Array.from(
        context.getImageData(0, 0, bitmap.width, bitmap.height).data,
      ),
    };
  }, dataUrl);
  return {
    width,
    height,
    at: (x, y) => {
      const at = (y * width + x) * 4;
      return [data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!];
    },
  };
}
