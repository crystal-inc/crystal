/**
 * Import a live URL into a brand-new workspace.
 *
 * The file is created empty (named after the URL host) and opened at once;
 * capturing the page takes the longest, so it runs as a background job that
 * fills the file when ready (`webImportJobs`). The caller navigates to the
 * returned `workspaceId`.
 *
 * The capture step is injectable (`deps.render`) so tests run without a network
 * round-trip; production defaults to the typed oRPC capture client.
 */
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import { holdImportPlace } from '@/features/editor/core/operations/landing/holdImportPlace';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import { observeProduct } from '@/features/product-analytics/core/observe';
import type { CaptureResult, ImportFailureCode } from '@repo/api-contracts';
import type {
  WorkspaceCatalog,
  WorkspaceLocation,
  WorkspaceRef,
} from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import type { PageHostLookup } from '@/platform';
import { placeRightOfContent } from '@/features/editor/core/operations/placement/placeRightOfContent';
import { runWebImportJob } from './webImportJobs';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { LANDING_WRITE_SLICES } from '@/features/editor/core/operations/landing/landingWriteSlices';
import {
  callForRawResponseBody,
  type RawRpcAnswer,
} from '@/shared/api/rawResponseBody';
import type { CapturedPageSource } from '../background/convertCapturedPage';
import {
  convertCapturedPageInBackground,
  type CapturedPageImport,
} from '../background/convertCapturedPageInBackground';
import {
  captureFailureCode,
  createWebLayersCaptureRequest,
  renderWebLayers,
} from '@/features/web-import/api/captureClient';
import {
  registerImportedWorkspace,
  type RegisterImportedWorkspaceOptions,
  type CommittedWorkspace,
  createHostedCatalogApi,
} from '@/features/workspace-catalog';

export interface ImportWebPageDeps {
  beforeRegister?: () => void | Promise<void>;
  hosted?: RegisterImportedWorkspaceOptions['hosted'];
  assertCurrent?: () => void;
  catalog: WorkspaceCatalog;
  /** The project the import lands in — every workspace belongs to one. */
  location: WorkspaceLocation;
  /** Opens the created file to fill it, wherever the user is by then. */
  documents: WorkspaceDocumentService;
  reference(workspaceId: string): WorkspaceRef;
  generateId?: () => string;
  now?: () => number;
  /** Capture a URL. Defaults to the oRPC capture client; a device that captures pages itself
   *  passes its own (`nativeWebLayersRender`), whose tree is checked in the background. */
  render?: (url: string, signal?: AbortSignal) => Promise<CapturedPageSource>;
  /**
   * Ask this device whether the page's host name exists, before the file is
   * made (`BrowserHost.resolvePageHost`). Only for a capture this device makes
   * itself: a name it cannot resolve can never load here.
   */
  lookupHost?: (url: string) => Promise<PageHostLookup>;
}

/** What an import needs from a capture: the layer tree and what the capture warns about. */
export type WebLayersCapture = Pick<CaptureResult, 'layerTree'> & {
  readonly warnings: readonly {
    /** The capture's diagnostic code, when it has one. */
    readonly code?: string;
    readonly message: string;
  }[];
};

export interface ImportWebPageResult {
  committed?: CommittedWorkspace;
  /** The new workspace to navigate to. Its doc is held WARM until the editor
   *  opens it (see `createImportedWorkspace` — the handoff is deterministic). */
  workspaceId: string;
  /** Always empty: the page arrives later, and its warnings go to analytics. */
  warnings: readonly never[];
  /** Release the held warm doc if the user ABANDONS the import (cancel/close
   *  without opening the workspace). Skip it when navigating — the editor's open
   *  releases via the handoff claim. Idempotent. */
  dispose: () => void;
}

/**
 * The file's name: the URL's host without its last label (and a leading
 * `www.`), so `analytics.sentry.com` → `analytics.sentry`, `e2e.com` → `e2e`.
 */
export function fileNameFromUrl(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return url;
  }
  if (/^[\d.]+$/.test(host) || host.includes(':')) return host;
  const labels = host.replace(/^www\./, '').split('.');
  return labels.length > 1 ? labels.slice(0, -1).join('.') : labels[0]!;
}

/** The frame's name while the page is on its way: its host, without `www.`. */
function pageHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Normalize a user-typed target into a fetchable URL: trim it and prepend
 * `https://` when no scheme was given, so a bare host like `stripe.com` becomes
 * `https://stripe.com`. An explicit scheme (`http://`, `https://`, …) is kept.
 */
export function normalizeImportUrl(input: string): string {
  const trimmed = input.trim();
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed.replace(/^\/+/, '')}`;
}

export async function importWebPage(
  url: string,
  deps: ImportWebPageDeps,
): Promise<ImportWebPageResult> {
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  const render: (
    url: string,
    signal: AbortSignal,
  ) => Promise<CapturedPageSource> =
    deps.render ??
    (deps.hosted
      ? (url, signal) => {
          deps.hosted!.runtime.scope.assertActive();
          const api = createHostedCatalogApi(
            deps.hosted!.runtime.scope,
            deps.hosted!.origin,
          );
          return capturedPageSource(
            callForRawResponseBody((context) =>
              api.capture.renderWebLayers(createWebLayersCaptureRequest(url), {
                signal,
                context,
              }),
            ),
          );
        }
      : (url, signal) =>
          capturedPageSource(
            callForRawResponseBody((context) =>
              renderWebLayers(url, undefined, undefined, undefined, {
                context,
                signal,
              }),
            ),
          ));
  // The capture's answer is large: it is taken undecoded (or, from a device,
  // unchecked) and parsed with the conversion, off this thread.
  const target = normalizeImportUrl(url);
  // A page whose name does not exist fails here, before any file is made.
  // The host bounds the lookup and answers `unknown` when it cannot tell.
  const lookup = deps.lookupHost?.(target).catch(() => 'unknown' as const);
  // The worker loads while the page is captured.
  prepareBackgroundTasks();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  await deps.beforeRegister?.();
  if ((await lookup) === 'unresolvable') throw new UnresolvablePageError();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  const { workspaceId, dispose, committed } = await registerImportedWorkspace({
    hosted: deps.hosted,
    assertCurrent: deps.assertCurrent,
    catalog: deps.catalog,
    location: deps.location,
    generateId: deps.generateId,
    now: deps.now,
    workspaceName: fileNameFromUrl(target),
    populate: async () => {},
  });
  const ref = deps.reference(workspaceId);
  const hostedScope = deps.hosted?.runtime.scope;
  // A device that captures pages itself brings its own `render`.
  const engine = deps.render ? 'device' : 'crystal';
  const owners = [deps.documents.lifetime, hostedScope?.signal].filter(
    (signal): signal is AbortSignal => signal !== undefined,
  );
  runWebImportJob(
    workspaceId,
    (signal) =>
      reportFailure(signal, engine, (reached) =>
        fillFromWebPage(
          target,
          render,
          deps.documents,
          ref,
          signal,
          () => hostedScope?.assertActive(),
          reached,
        ),
      ),
    {
      signal: owners.length > 0 ? AbortSignal.any(owners) : undefined,
      catalog: deps.catalog,
    },
  );
  // Warnings are not shown for a web import; they go to analytics only.
  return {
    workspaceId,
    warnings: [],
    // The file exists and is listed: releasing the warm doc leaves its job
    // running. The job ends with its owner or its file (`runWebImportJob`).
    dispose,
    committed,
  };
}

/**
 * The place a page holds while it is captured: the capture width
 * (`createWebLayersCaptureRequest`) and the height of a typical long page,
 * since its real height is known only once the capture is done.
 */
const HELD_PAGE_SIZE = { width: 1440, height: 3600 } as const;

/** What a failure means at the step an attempt has reached. */
type FailureAt = (error: unknown) => ImportFailureCode;

/**
 * Runs one attempt and reports why it failed to analytics, once, as a closed
 * code: never the address, the page or the error's text. Giving up is not a
 * failure.
 */
async function reportFailure(
  signal: AbortSignal,
  engine: 'crystal' | 'device',
  attempt: (reached: (failure: FailureAt) => void) => Promise<void>,
): Promise<void> {
  let failure: FailureAt = () => 'unknown';
  try {
    await attempt((next) => {
      failure = next;
    });
  } catch (error) {
    if (!signal.aborted)
      observeProduct({
        type: 'import.failed',
        source: 'web',
        code: failure(error),
        engine,
      });
    throw error;
  }
}

/**
 * Holds the page's place in the created file with a frame at once, captures
 * the page, and fills the frame; the page enters undo history as one step
 * once it shows. The frame, never undoable itself, can be moved or deleted
 * meanwhile; deleting it abandons the import.
 */
async function fillFromWebPage(
  target: string,
  render: (url: string, signal: AbortSignal) => Promise<CapturedPageSource>,
  documents: WorkspaceDocumentService,
  ref: WorkspaceRef,
  signal: AbortSignal,
  assertAuthority: () => void,
  reached: (failure: FailureAt) => void,
): Promise<void> {
  reached(() => 'open-failed');
  const opened = await documents.open(ref, signal);
  reached(() => 'write-failed');
  let converted: Extract<CapturedPageImport, { ok: true }>;
  try {
    const page = opened.doc.getPages()[0];
    // The file may already hold work: the frame goes beside it.
    const place = page
      ? placeRightOfContent(page.sceneGraph, HELD_PAGE_SIZE)
      : null;
    const held =
      page && place
        ? await holdImportPlace({
            doc: opened.doc,
            pageId: page.id,
            label: 'Import web page',
            frame: { ...place, ...HELD_PAGE_SIZE, name: pageHost(target) },
          })
        : null;
    // Until the content lands, aborting gives the held place up and stops
    // whatever is still being written.
    const giveUp = () => held?.cancel();
    signal.addEventListener('abort', giveUp, { once: true });
    try {
      try {
        signal.throwIfAborted();
        reached(captureFailureCode);
        const source = await untilAborted(render(target, signal), signal);
        reached((error) =>
          error instanceof InvalidCapturedPageError
            ? 'invalid-page'
            : 'conversion-failed',
        );
        // Lower the captured tree into the shared source-IR (content-addressed
        // image assets + a validated, parents-first node graph + warnings) in
        // the background, then rebuild its text bodies here a slice at a time,
        // so the canvas keeps its frames throughout.
        const outcome = await convertCapturedPageInBackground(
          { source },
          { slices: LANDING_WRITE_SLICES, signal },
        );
        if (!outcome.ok) throw new InvalidCapturedPageError();
        converted = outcome;
        reached(() => 'write-failed');
        // The capture took a while: write only for an owner still allowed to.
        signal.throwIfAborted();
        assertAuthority();
      } catch (error) {
        held?.cancel();
        throw error;
      }
      const { ir } = converted;
      if (held) {
        await held.fill(ir);
        signal.throwIfAborted();
      } else
        await finalizeSourceImport(opened.doc, ir, {
          label: 'Import web page',
          renamePages: false,
          slices: {
            ...MAIN_THREAD_WRITE_SLICES,
            yield: async () => {
              await MAIN_THREAD_WRITE_SLICES.yield();
              signal.throwIfAborted();
            },
          },
        });
    } finally {
      signal.removeEventListener('abort', giveUp);
    }
  } finally {
    await opened.close();
  }
  observeImportWarnings('web', [
    ...converted.warnings.map((w) => ({ kind: w.code ?? 'capture' })),
    ...converted.ir.warnings.map((w) => ({ kind: w.feature })),
  ]);
}

/** `work`, or the signal's reason once it aborts, whichever comes first. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

/** A page whose host name does not exist, so no capture of it can load. */
export class UnresolvablePageError extends Error {
  override name = 'UnresolvablePageError';
  constructor() {
    super("The page's host name does not resolve");
  }
}

/** A page this device captured that is not a layer tree the import reads. */
export class InvalidCapturedPageError extends Error {
  override name = 'InvalidCapturedPageError';
  constructor() {
    super('The captured page is not a valid layer tree');
  }
}

/** The capture call's answer, undecoded when the transport could keep it so. */
async function capturedPageSource(
  answer: Promise<RawRpcAnswer<WebLayersCapture>>,
): Promise<CapturedPageSource> {
  const taken = await answer;
  return taken.kind === 'body'
    ? { kind: 'rpc-body', bytes: taken.bytes }
    : { kind: 'capture', capture: taken.value };
}
