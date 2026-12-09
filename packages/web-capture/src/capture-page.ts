import type { CaptureWarning, WebImportLayerNode } from '@repo/api-contracts';
import {
  CaptureFailedError,
  CaptureLimitError,
  CaptureRootNotFoundError,
  CaptureTimeoutError,
  type CaptureHost,
} from './capture-host';
import { raceAbort, withinMs } from './capture-deadline';
import { DEFAULT_CAPTURE_LIMITS, type CaptureLimits } from './capture-limits';
import type {
  CapturePageOptions,
  CaptureResult,
  CaptureRoot,
  PreparedPageCapture,
  PreparePageCaptureOptions,
} from './capture-options';
import {
  extractPageLayers,
  type PageLayerExtractionV1,
} from './extract-page-layers';
import { captureSourceFonts } from './fonts/capture-source-fonts';
import { releaseCaptureState } from './in-page/release-state';
import {
  captureEditableScrollStates,
  planEditableScrollStates,
  type EditableScrollPlan,
} from './pipeline/editable-scroll-states';
import {
  collapseScrollTracks,
  restoreScrollTracksInPage,
  type CollapsedScrollTracks,
} from './pipeline/collapse-scroll-tracks';
import { assertCapturePixelBudget } from './pipeline/pixel-budget';
import { preparePageForCapture } from './pipeline/prepare-page';
import { resolveCaptureRoot } from './pipeline/resolve-root';
import { restoreScrollTravel } from './pipeline/restore-scroll-travel';

/**
 * The one capture step sequence, for any host: pixel budget → start from the top → prepare the
 * page (fonts, images, stability, the full-height lazy-content pass, animations settled) →
 * resolve the element root → extract the layer tree → collect local scroll components → embed the page's
 * own fonts. Everything runs under ONE `maxCaptureMs` deadline that `options.signal` can also
 * end; the abandoned work is the host's to tear down with its page.
 *
 * Launching, navigating, screenshots and network policy stay with the host.
 *
 * An element capture (`options.root`) prepares the whole page the same way but does not sample
 * scroll states: those are composed into the page's own sections, which an element capture
 * does not have.
 *
 * It is exactly `preparePageCapture` followed by one capture of the prepared page, both under
 * that single deadline.
 */
export async function capturePage(
  host: CaptureHost,
  options: CapturePageOptions,
): Promise<CaptureResult> {
  const startedAt = Date.now();
  const limits = resolveLimits(options);
  return underDeadline(
    limits,
    options.signal,
    options.log,
    async (deadline) => {
      const preparation = await prepare(host, options.viewport, limits);
      return captureContent(host, preparation, options.root, {
        limits,
        startedAt,
        deadline,
        ...(options.log ? { log: options.log } : {}),
        ...(options.probeControls === false ? { probeControls: false } : {}),
      });
    },
  );
}

/**
 * Prepare a loaded page once — start from the top, then fonts, images, stability, the
 * full-height lazy-content pass and settled animations, which are page-wide and do not depend
 * on any element — and capture element roots from it as often as the caller asks.
 *
 * Preparation runs under its own `maxCaptureMs` deadline (and `options.signal`); each
 * `captureRoot` under another one (and its own signal). Roots are captured one at a time, in
 * call order, whatever their callers' timing: they share the page, its scroll and its in-page
 * state. Each root is released when its capture ends, so the next one finds the page as
 * preparation left it.
 *
 * `capturePage(host, { …, root })` is this preparation and one `captureRoot(root)`, so a
 * prepared root captures what a fresh element capture of the same loaded page would. What a
 * long-lived handle cannot promise is that the PAGE has not moved on in the meantime: script
 * that changes the DOM after preparation (a carousel, a live feed) is captured as it stands
 * when the root is captured.
 */
export async function preparePageCapture(
  host: CaptureHost,
  options: PreparePageCaptureOptions,
): Promise<PreparedPageCapture> {
  const limits = resolveLimits(options);
  const preparation = await underDeadline(
    limits,
    options.signal,
    options.log,
    () => prepare(host, options.viewport, limits),
  );
  // Roots share one page: the next one starts when the last one has released its state.
  let queue: Promise<void> = Promise.resolve();
  return {
    warnings: preparation.warnings,
    captureRoot(root, rootOptions = {}) {
      const startedAt = Date.now();
      const { signal } = rootOptions;
      const turn = queue;
      let free = (): void => {};
      queue = new Promise<void>((resolve) => (free = resolve));
      // The capture itself, once it has started — distinct from what its caller is answered.
      let work: Promise<CaptureResult> | undefined;
      // A root cancelled while it waits is answered at once; it never reaches the page.
      const waited = signal ? raceAbort(turn, signal) : turn;
      const result = waited.then(() =>
        underDeadline(limits, signal, options.log, (deadline) => {
          work = (async () => {
            // The page may have scrolled itself since it was prepared.
            await withinMs(
              host.evaluate(scrollToTop, undefined),
              limits.maxEvaluateMs,
              'scroll to the top',
            );
            return captureContent(host, preparation, root, {
              limits,
              startedAt,
              deadline,
              ...(options.log ? { log: options.log } : {}),
              ...(options.probeControls === false
                ? { probeControls: false }
                : {}),
            });
          })();
          return work;
        }),
      );
      // A deadline or signal stops the caller waiting, not the work: the page is free only once
      // this root's own capture has ended and released its state.
      void turn
        .then(() => result.catch(() => undefined))
        .then(() => work?.catch(() => undefined))
        .then(free);
      return result;
    },
  };
}

interface Preparation {
  readonly viewport: CapturePageOptions['viewport'];
  /** The document's height when it was prepared, in CSS px. */
  readonly height: number;
  readonly warnings: readonly CaptureWarning[];
}

function resolveLimits(options: {
  viewport: CapturePageOptions['viewport'];
  limits?: Partial<CaptureLimits>;
}): CaptureLimits {
  const limits: CaptureLimits = {
    ...DEFAULT_CAPTURE_LIMITS,
    ...options.limits,
  };
  const { viewport } = options;
  assertCapturePixelBudget(
    viewport.width,
    viewport.height,
    viewport.pixelRatio,
    limits,
  );
  return limits;
}

/** Self-contained: serialized into the page. A page restored mid-scroll would place fixed elements wherever the viewport sat. */
function scrollToTop(): void {
  scrollTo({ top: 0, left: 0, behavior: 'instant' });
}

async function prepare(
  host: CaptureHost,
  viewport: CapturePageOptions['viewport'],
  limits: CaptureLimits,
): Promise<Preparation> {
  await withinMs(
    host.evaluate(scrollToTop, undefined),
    limits.maxEvaluateMs,
    'scroll to the top',
  );
  const { height, warnings } = await preparePageForCapture(
    host,
    viewport.fullHeight,
    limits,
  );
  return { viewport, height, warnings };
}

/** One capture of a prepared page: the whole page when `root` is absent, else that element. */
async function captureContent(
  host: CaptureHost,
  preparation: Preparation,
  root: CaptureRoot | undefined,
  {
    limits,
    startedAt,
    deadline,
    log,
    probeControls,
  }: {
    limits: CaptureLimits;
    startedAt: number;
    /** Aborts when the capture's deadline passes or its caller cancels it. */
    deadline: AbortSignal;
    log?: CapturePageOptions['log'];
    probeControls?: boolean;
  },
): Promise<CaptureResult> {
  const step = <T>(label: string, work: Promise<T>) =>
    withinMs(work, limits.maxEvaluateMs, label);
  const { viewport } = preparation;
  const captureWarnings: CaptureWarning[] = [...preparation.warnings];
  // An element's own box bounds its capture; only a page capture is clamped to a page height.
  const clampsPage = viewport.fullHeight && !root;
  const fullHeight = clampsPage
    ? Math.max(viewport.height, preparation.height)
    : viewport.height;
  let pageHeight = clampsPage
    ? Math.min(fullHeight, limits.maxPageHeight)
    : fullHeight;
  // Decided once the scroll distance is out: the cap applies to what is left.
  const clampToCap = (height: number): number => {
    if (clampsPage && height > limits.maxPageHeight) {
      captureWarnings.push({
        code: 'PAGE_TRUNCATED',
        severity: 'warning',
        message: `page height ${height}px exceeds cap ${limits.maxPageHeight}px; truncated`,
      });
      return limits.maxPageHeight;
    }
    return height;
  };

  const rootKey = root ? host.newStateKey() : undefined;
  // Font jobs outlive nothing that wants them: the font step timing out, the capture's deadline
  // or signal, and the capture ending (a job started ahead that the font step never consumed)
  // each stop the jobs that have not started and tell the host about the running ones.
  const fontJobs = new AbortController();
  let scrollPlan: EditableScrollPlan | undefined;
  let collapsed: CollapsedScrollTracks | undefined;
  let collapseStarted = false;
  const restoreTracks = async () => {
    // Gated on the page having started collapsing, not on its answer: that
    // can be lost after the page collapsed, and restoring is idempotent.
    if (!scrollPlan || !collapseStarted) return;
    await step(
      'restore scroll tracks',
      host.evaluate(restoreScrollTracksInPage, scrollPlan.key),
    );
  };
  const stopFonts = (): void => fontJobs.abort(deadline.reason);
  deadline.addEventListener('abort', stopFonts, { once: true });
  try {
    if (root && rootKey) {
      const found = await step(
        'resolve the capture root',
        host.evaluate(resolveCaptureRoot, {
          key: rootKey,
          ...('selector' in root
            ? { selector: root.selector }
            : {
                path: root.path,
                ...(root.tag !== undefined ? { tag: root.tag } : {}),
              }),
        }),
      );
      if (!found)
        throw new CaptureRootNotFoundError(
          `no element matches the capture root "${'selector' in root ? root.selector : root.path}"`,
        );
    }
    const deps = {
      limits,
      ...(probeControls === false ? { probeControls } : {}),
      // An element's own box bounds its capture; the page height bounds a page capture.
      ...(rootKey ? { rootKey } : { pageHeight }),
      ...(log ? { log } : {}),
    };
    if (viewport.fullHeight && !rootKey)
      scrollPlan = await planEditableScrollStates(host, deps);
    const kept = new Set<number>();
    let extraction!: PageLayerExtractionV1;
    let height = fullHeight;
    for (let attempt = 0; ; attempt++) {
      // A sticky story's scroll distance is time, not room: the page is measured
      // without it, and its tracks get it back for its states to be scrolled to.
      if (scrollPlan) {
        collapseStarted = false;
        collapsed = await step(
          'collapse scroll tracks',
          collapseScrollTracks(
            host,
            scrollPlan.key,
            (
              scrollPlan.scenes?.scenes.map((scene) => scene.range) ?? []
            ).filter(
              (range) =>
                attempt === 0 || kept.has(range.ownerSourceKey ?? Number.NaN),
            ),
            () => (collapseStarted = true),
          ),
        );
      }
      height = collapsed?.total
        ? Math.max(viewport.height, Math.min(fullHeight, collapsed.height))
        : fullHeight;
      pageHeight = clampsPage ? Math.min(height, limits.maxPageHeight) : height;
      extraction = await extractPageLayers(host, {
        ...deps,
        ...(rootKey ? {} : { pageHeight }),
        ...(scrollPlan ? { identityKey: `${scrollPlan.key}_identity` } : {}),
        // Planned against the full page; a collapsed one moves its stops.
        ...(scrollPlan?.nextViewport && !collapsed?.total
          ? { nextViewport: scrollPlan.nextViewport }
          : {}),
      });
      // Nothing collapsed, nothing for a failed restore to leave behind.
      if (collapsed?.total) await restoreTracks();
      else await restoreTracks().catch(() => undefined);
      if (scrollPlan)
        extraction = await captureEditableScrollStates(
          host,
          extraction,
          deps,
          scrollPlan,
        );
      if (!collapsed?.total) break;
      const scenes = sceneOwners(extraction);
      const dropped = [...collapsed.removed.keys()].filter(
        (key) => !scenes.has(key),
      );
      const restored = dropped.reduce(
        (sum, key) => sum + collapsed!.removed.get(key)!,
        0,
      );
      // A dropped story's distance goes back into the tree, without capturing the page again.
      if (
        dropped.length &&
        height === collapsed.height &&
        extraction.layerTree.root.rect.height === height &&
        (!clampsPage || height + restored <= limits.maxPageHeight) &&
        dropped.every((key) =>
          restoreScrollTravel(
            extraction.layerTree.root,
            key,
            collapsed!.removed.get(key)!,
          ),
        )
      ) {
        height += restored;
        collapsed = {
          removed: new Map(
            [...collapsed.removed].filter(([key]) => !dropped.includes(key)),
          ),
          total: collapsed.total - restored,
          height: collapsed.height + restored,
        };
        dropped.length = 0;
      }
      if (!dropped.length) {
        markCollapsedStories(extraction, collapsed);
        break;
      }
      // Only a story that keeps its states may give up its distance; a second miss collapses none.
      kept.clear();
      if (attempt === 0)
        for (const key of collapsed.removed.keys())
          if (scenes.has(key)) kept.add(key);
    }
    pageHeight = clampToCap(height);
    const { layerTree, warnings: normalizeWarnings } = extraction;
    // Embedding the page's fonts improves fidelity but is not the capture: when it outlives its
    // step, the tree keeps its CSS families and the capture says so.
    const sourceFonts = await step(
      'capture exact source fonts',
      captureSourceFonts(host, layerTree, limits, {
        signal: fontJobs.signal,
        faces: extraction.sourceFontFaces ?? [],
      }),
    ).catch((error: unknown) => {
      if (!(error instanceof CaptureTimeoutError)) throw error;
      fontJobs.abort(error);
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
    deadline.removeEventListener('abort', stopFonts);
    fontJobs.abort();
    await restoreTracks().catch(() => undefined);
    await scrollPlan?.dispose();
    if (rootKey)
      await step(
        'release the capture root',
        host.evaluate(releaseCaptureState, rootKey),
      ).catch(() => undefined);
  }
}

/**
 * Runs `work` under one `maxCaptureMs` deadline that `signal` can also end, and maps what it
 * throws onto the capture's error vocabulary.
 */
async function underDeadline<T>(
  limits: CaptureLimits,
  signal: AbortSignal | undefined,
  log: CapturePageOptions['log'] | undefined,
  work: (deadline: AbortSignal) => Promise<T>,
): Promise<T> {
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
  try {
    // Cancelled before it began: no host call is issued.
    if (deadline.signal.aborted) throw deadline.signal.reason;
    return await raceAbort(work(deadline.signal), deadline.signal);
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
    log?.('capture: unexpected failure', { err: thrown });
    throw new CaptureFailedError(
      'capture failed: the page could not be rendered',
      { cause: thrown },
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }
}

/** The source keys of the story owners that kept their states. */
function sceneOwners(extraction: {
  layerTree: { root: WebImportLayerNode };
}): Set<number> {
  const owners = new Set<number>();
  const visit = (node: WebImportLayerNode): void => {
    const key = node.interaction?.sourceKey;
    if (node.interaction?.scrollScene && key !== undefined) owners.add(key);
    if (node.kind === 'frame') node.children.forEach(visit);
  };
  visit(extraction.layerTree.root);
  return owners;
}

/** A story whose track gave up its distance says so: what is left of it. */
function markCollapsedStories(
  extraction: { layerTree: { root: WebImportLayerNode } },
  collapsed: CollapsedScrollTracks,
): void {
  const visit = (node: WebImportLayerNode): void => {
    const scene = node.interaction?.scrollScene;
    const key = node.interaction?.sourceKey;
    const removed = key === undefined ? undefined : collapsed.removed.get(key);
    if (scene && removed !== undefined) {
      const left = scene.activeEnd - removed - scene.start;
      // Within the collapse's own 2px tolerance, nothing is left.
      scene.activeEnd = left < 2 ? scene.start : scene.start + left;
    }
    if (node.kind === 'frame') node.children.forEach(visit);
  };
  visit(extraction.layerTree.root);
}
