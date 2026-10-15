import type { CaptureWarning } from '@repo/api-contracts';
import {
  CaptureFailedError,
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  type CaptureHost,
} from './capture-host';
import { raceAbort, withinMs } from './capture-deadline';
import { DEFAULT_CAPTURE_LIMITS, type CaptureLimits } from './capture-limits';
import type { CapturePageOptions, CaptureResult } from './capture-options';
import { extractPageLayers } from './extract-page-layers';
import { captureSourceFonts } from './fonts/capture-source-fonts';
import { releaseCaptureState } from './in-page/release-state';
import { captureEditableScrollStates } from './pipeline/editable-scroll-states';
import { assertCapturePixelBudget } from './pipeline/pixel-budget';
import { preparePageForCapture } from './pipeline/prepare-page';
import { resolveCaptureRoot } from './pipeline/resolve-root';

/**
 * The one capture step sequence, for any host: pixel budget → start from the top → prepare the
 * page (fonts, images, stability, the full-height lazy-content pass, animations settled) →
 * resolve the element root → extract the layer tree → unfold scroll states → embed the page's
 * own fonts. Everything runs under ONE `maxCaptureMs` deadline that `options.signal` can also
 * end; the abandoned work is the host's to tear down with its page.
 *
 * Launching, navigating, screenshots and network policy stay with the host.
 *
 * An element capture (`options.root`) prepares the whole page the same way but does not unfold
 * scroll states: those are composed into the page's own sections, which an element capture
 * does not have.
 */
export async function capturePage(
  host: CaptureHost,
  options: CapturePageOptions,
): Promise<CaptureResult> {
  const startedAt = Date.now();
  const limits: CaptureLimits = { ...DEFAULT_CAPTURE_LIMITS, ...options.limits };
  const { viewport, signal } = options;
  assertCapturePixelBudget(
    viewport.width,
    viewport.height,
    viewport.pixelRatio,
    limits,
  );

  const deadline = new AbortController();
  const timer = setTimeout(
    () =>
      deadline.abort(
        new CaptureTimeoutError(
          `capture exceeded its ${limits.maxCaptureMs}ms deadline`,
        ),
      ),
    limits.maxCaptureMs,
  );
  const onCallerAbort = (): void => deadline.abort(signal?.reason);
  signal?.addEventListener('abort', onCallerAbort, { once: true });
  if (signal?.aborted) onCallerAbort();
  if (deadline.signal.aborted) {
    // Cancelled before it began: no host call is issued.
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
    throw deadline.signal.reason;
  }

  const run = async (): Promise<CaptureResult> => {
    const step = <T>(label: string, work: Promise<T>) =>
      withinMs(work, limits.maxEvaluateMs, label);
    // A page restored mid-scroll would place fixed elements wherever the viewport sat.
    await step(
      'scroll to the top',
      host.evaluate(
        () => scrollTo({ top: 0, left: 0, behavior: 'instant' }),
        undefined,
      ),
    );
    const captureWarnings: CaptureWarning[] = [];
    const preparation = await preparePageForCapture(
      host,
      viewport.fullHeight,
      limits,
    );
    captureWarnings.push(...preparation.warnings);
    let pageHeight = viewport.height;
    // An element's own box bounds its capture; only a page capture is clamped to a page height.
    if (viewport.fullHeight && !options.root) {
      pageHeight = Math.max(viewport.height, preparation.height);
      if (pageHeight > limits.maxPageHeight) {
        captureWarnings.push({
          code: 'PAGE_TRUNCATED',
          severity: 'warning',
          message: `page height ${pageHeight}px exceeds cap ${limits.maxPageHeight}px; truncated`,
        });
        pageHeight = limits.maxPageHeight;
      }
    }

    const rootKey = options.root ? host.newStateKey() : undefined;
    try {
      if (options.root && rootKey) {
        const found = await step(
          'resolve the capture root',
          host.evaluate(resolveCaptureRoot, {
            path: options.root.path,
            key: rootKey,
            ...(options.root.tag !== undefined
              ? { tag: options.root.tag }
              : {}),
          }),
        );
        if (!found)
          throw new CaptureRootNotFoundError(
            `no element matches the capture root "${options.root.path}"`,
          );
      }
      const deps = {
        limits,
        // An element's own box bounds its capture; the page height bounds a page capture.
        ...(rootKey ? { rootKey } : { pageHeight }),
        ...(options.log ? { log: options.log } : {}),
      };
      let extraction = await extractPageLayers(host, deps);
      if (viewport.fullHeight && !rootKey)
        extraction = await captureEditableScrollStates(host, extraction, deps);
      const { layerTree, warnings: normalizeWarnings } = extraction;
      // Embedding the page's fonts improves fidelity but is not the capture: when it outlives its
      // step, the tree keeps its CSS families and the capture says so.
      const sourceFonts = await step(
        'capture exact source fonts',
        captureSourceFonts(host, layerTree, limits),
      ).catch((error: unknown) => {
        if (!(error instanceof CaptureTimeoutError)) throw error;
        return null;
      });
      if (sourceFonts) {
        sourceFonts.apply();
        normalizeWarnings.push(...sourceFonts.warnings);
      } else
        normalizeWarnings.push({
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message:
            'Source font capture exceeded its time budget; editable text keeps its CSS font families',
        });
      return {
        layerTree,
        warnings: [...captureWarnings, ...normalizeWarnings],
        metrics: {
          layerNodes: extraction.nodeCount,
          assets: layerTree.assets.length,
          fonts: layerTree.fonts?.length ?? 0,
          pageHeight: rootKey ? layerTree.root.rect.height : pageHeight,
          elapsedMs: Date.now() - startedAt,
        },
      };
    } finally {
      if (rootKey)
        await step(
          'release the capture root',
          host.evaluate(releaseCaptureState, rootKey),
        ).catch(() => undefined);
    }
  };

  try {
    return await raceAbort(run(), deadline.signal);
  } catch (thrown) {
    // The deadline (or the caller) ended the capture: its reason is the answer, whatever the
    // host happened to surface first.
    if (deadline.signal.aborted) throw deadline.signal.reason;
    if (
      thrown instanceof Error &&
      thrown.message.includes('CRYSTAL_CAPTURE_ROOT_DETACHED')
    )
      throw new CaptureRootNotFoundError(
        'the capture root left the page during capture',
      );
    if (
      thrown instanceof CaptureLimitError ||
      thrown instanceof CaptureTimeoutError ||
      thrown instanceof CaptureFailedError ||
      thrown instanceof CaptureRootNotFoundError
    )
      throw thrown;
    // Anything else is the host failing to drive the page (an evaluation error, a crashed
    // renderer, the extractor tripping on a hostile DOM).
    options.log?.('capture: unexpected failure', { err: thrown });
    throw new CaptureFailedError(
      'capture failed: the page could not be rendered',
      { cause: thrown },
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}
