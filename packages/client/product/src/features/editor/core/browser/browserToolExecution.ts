import {
  BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS,
  BrowserExecutionSchema,
  BrowserWorkspaceInputSchema,
  type BrowserExecution,
  type BrowserWorkspaceInput,
} from '@repo/api-contracts';
import { normalizeBrowserUrl, type BrowserHost } from '@/platform/BrowserHost';
import type { BrowserPagePlacement } from './placeBrowserPageOnCanvas';

/** A hidden load is captured at the Insert page viewport. */
const INSPECT_VIEWPORT = { width: 1440, height: 900, pixelRatio: 1 } as const;
const INSPECT_TIMEOUT_MS = 25_000;

/**
 * The workspace's `browser` tool. Nothing is shown: `open` and `inspect` load
 * the address hidden and return its screenshot, and `place_on_canvas` lands a
 * hidden capture of it on a canvas page.
 */
export function createBrowserToolExecution(deps: {
  /** Throws a `code: message` error while the workspace cannot be used. */
  assertAccess(): void;
  readonly host: Pick<BrowserHost, 'captureScreenshot'>;
  /** Places a page on the workspace's canvas. */
  placeOnCanvas?(
    request: { url: string; selector?: string; pageId?: string },
    signal: AbortSignal,
  ): Promise<BrowserPagePlacement>;
}) {
  const inspect = async (
    url: string,
    operationId: string,
    signal: AbortSignal,
  ): Promise<BrowserExecution> => {
    if (!deps.host.captureScreenshot)
      throw new Error(
        'capture-unavailable: this browser cannot inspect a hidden page',
      );
    const screenshot = await deps.host.captureScreenshot({
      url,
      viewport: INSPECT_VIEWPORT,
      signal,
    });
    signal.throwIfAborted();
    deps.assertAccess();
    if (!screenshot.ok)
      throw new Error(`${screenshot.error}: ${screenshot.message}`);
    return BrowserExecutionSchema.parse({
      result: {
        viewId: operationId,
        url,
        title: new URL(url).host,
        loading: false,
        visible: false,
        focused: false,
      },
      image: screenshot.image,
    });
  };
  return async (
    raw: BrowserWorkspaceInput,
    operationId: string,
    signal?: AbortSignal,
  ): Promise<BrowserExecution> => {
    const input = BrowserWorkspaceInputSchema.parse(raw);
    const bounded = AbortSignal.any([
      AbortSignal.timeout(
        input.action === 'place_on_canvas'
          ? BROWSER_PLACE_ON_CANVAS_TIMEOUT_MS
          : INSPECT_TIMEOUT_MS,
      ),
      ...(signal ? [signal] : []),
    ]);
    bounded.throwIfAborted();
    deps.assertAccess();
    const url = normalizeBrowserUrl(input.url);
    if (input.action !== 'place_on_canvas')
      return inspect(url, operationId, bounded);
    const place = deps.placeOnCanvas;
    if (!place)
      throw new Error(
        'canvas-unavailable: this workspace cannot place pages on a canvas',
      );
    const placing = place(
      {
        url,
        ...(input.element ? { selector: input.element.selector } : {}),
        ...(input.pageId !== undefined ? { pageId: input.pageId } : {}),
      },
      bounded,
    );
    const placed = await new Promise<BrowserPagePlacement>(
      (resolve, reject) => {
        const abort = () => reject(bounded.reason);
        bounded.addEventListener('abort', abort, { once: true });
        placing
          .then(resolve, reject)
          .finally(() => bounded.removeEventListener('abort', abort));
      },
    );
    return BrowserExecutionSchema.parse({
      result: {
        placed: {
          url,
          name: placed.name,
          pageId: placed.pageId,
          rootIds: placed.rootIds,
        },
      },
    });
  };
}
