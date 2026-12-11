import type { SourceImportIR } from '@repo/engine/import';
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import type { BrowserHost } from '@/platform/BrowserHost';
import { LANDING_WRITE_SLICES } from '@/features/editor/core/operations/landing/landingWriteSlices';
import { convertCapturedPageInBackground } from '@/features/web-import';
import { capturePixelRatio } from '@/shared/web-capture/capturePixelRatio';
import { INSERT_PAGE_VIEWPORT } from '@/shared/web-capture/pageCaptureViewport';

export type BrowserCaptureOutcome =
  | {
      ok: true;
      ir: SourceImportIR;
      name: string;
      warnings: readonly string[];
    }
  | { ok: false; message: string; notFound?: true };

/** The page to capture: its address, and its title when known. */
export interface BrowserCapturePage {
  readonly url: string;
  readonly title?: string;
}

const FAILED = 'This page could not be captured.';
const UNAVAILABLE = 'Capturing is not available in this browser.';
const FALLBACK_NAME = 'Web page';

/**
 * Capture a fresh, hidden load of a page at `INSERT_PAGE_VIEWPORT` — the whole
 * page, or the first element `selector` matches — then normalize it into the
 * shared source-import IR in the background, its text bodies rebuilt here in
 * frame-sized slices. `signal` ends it early, rejecting with its reason.
 */
export async function captureFromBrowser(
  host: Pick<BrowserHost, 'capturePage'>,
  page: BrowserCapturePage,
  options: {
    readonly signal?: AbortSignal;
    readonly pixelRatio?: number;
    /** The first element this CSS selector matches. */
    readonly selector?: string;
  } = {},
): Promise<BrowserCaptureOutcome> {
  const { signal, selector } = options;
  // The worker loads while the page is captured.
  prepareBackgroundTasks();
  if (!host.capturePage) return { ok: false, message: UNAVAILABLE };
  const result = await host.capturePage({
    url: page.url,
    viewport: {
      ...INSERT_PAGE_VIEWPORT,
      // The dashboard's import density, so one page comes back at one resolution either way.
      pixelRatio: capturePixelRatio(options.pixelRatio ?? 1),
    },
    ...(selector !== undefined ? { rootSelector: selector } : {}),
    ...(signal ? { signal } : {}),
  });
  signal?.throwIfAborted();
  if (!result.ok)
    return {
      ok: false,
      message: result.message,
      ...(selector !== undefined && result.error === 'root-not-found'
        ? { notFound: true as const }
        : {}),
    };
  const name = captureName(page);
  const converted = await convertCapturedPageInBackground(
    {
      source: {
        kind: 'device-capture',
        layerTree: result.layerTree,
        warnings: result.warnings,
      },
      rootName: name,
      validate: true,
    },
    { slices: LANDING_WRITE_SLICES, ...(signal ? { signal } : {}) },
  );
  signal?.throwIfAborted();
  if (!converted.ok) return { ok: false, message: FAILED };
  const { ir } = converted;
  return {
    ok: true,
    ir,
    name,
    warnings: ir.warnings.map((warning) => warning.reason),
  };
}

/** The page title, else its host. */
function captureName(page: BrowserCapturePage): string {
  if (page.title) return page.title;
  try {
    return new URL(page.url).host || FALLBACK_NAME;
  } catch {
    return FALLBACK_NAME;
  }
}
