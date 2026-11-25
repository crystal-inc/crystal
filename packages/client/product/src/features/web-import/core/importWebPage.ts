/**
 * Import a live URL into a brand-new workspace.
 *
 * The file is created empty (named after the URL host) and the caller
 * navigates to it at once; capturing the page takes the longest, so it runs as
 * the file's fill (`workspaceFills`): opening the file waits for it on the
 * file's own loading surface, whose bar covers the import and then the
 * opening. The editor opens once the page is in the file.
 *
 * The capture step is injectable (`deps.render`) so tests run without a network
 * round-trip; production defaults to the typed oRPC capture client.
 */
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import { MAIN_THREAD_WRITE_SLICES } from '@/shared/mainThreadWriteSlices';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import type { CaptureResult } from '@repo/api-contracts';
import type {
  WorkspaceCatalog,
  WorkspaceLocation,
  WorkspaceRef,
} from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { placeRightOfContent } from '@/features/editor/core/operations/placement/placeRightOfContent';
import { placeSourceImportAt } from '@/features/editor/core/operations/placement/placeSourceImportAt';
import { runWorkspaceFill } from '@/features/workspace-runtime/workspaceFills';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import {
  abandonOpening,
  beginOpening,
  markOpening,
  type OpeningPrelude,
} from '@/features/editor/core/opening/openingProgress';
import { finalizeSourceImport } from '@repo/workspace/operations';
import {
  callForRawResponseBody,
  type RawRpcAnswer,
} from '@/shared/api/rawResponseBody';
import type { CapturedPageSource } from '../background/convertCapturedPage';
import { convertCapturedPageInBackground } from '../background/convertCapturedPageInBackground';
import {
  captureErrorMessage,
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
  render?: (url: string) => Promise<CapturedPageSource>;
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

/** What the import is called while it runs, and its page frame's name: the host, without `www.`. */
export function pageHost(url: string): string {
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
  const render: (url: string) => Promise<CapturedPageSource> =
    deps.render ??
    (deps.hosted
      ? (url) => {
          deps.hosted!.runtime.scope.assertActive();
          const api = createHostedCatalogApi(
            deps.hosted!.runtime.scope,
            deps.hosted!.origin,
          );
          return capturedPageSource(
            callForRawResponseBody((context) =>
              api.capture.renderWebLayers(createWebLayersCaptureRequest(url), {
                signal: deps.hosted!.runtime.scope.signal,
                context,
              }),
            ),
          );
        }
      : (url) =>
          capturedPageSource(
            callForRawResponseBody((context) =>
              renderWebLayers(url, undefined, undefined, undefined, {
                context,
              }),
            ),
          ));
  // The capture's answer is large: it is taken undecoded (or, from a device,
  // unchecked) and parsed with the conversion, off this thread.
  const target = normalizeImportUrl(url);
  // The worker loads while the page is captured.
  prepareBackgroundTasks();
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  await deps.beforeRegister?.();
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
  runWorkspaceFill(
    workspaceId,
    () =>
      fillFromWebPage(
        target,
        render,
        deps.documents,
        ref,
        deps.hosted?.runtime.scope.signal,
      ),
    captureErrorMessage,
  );
  // Warnings are not shown for a web import; they go to analytics only.
  return { workspaceId, warnings: [], dispose, committed };
}

/**
 * Importing a page is the first part of opening its file: the file's loading
 * bar stands for capture, conversion and the write, then for the opening.
 */
const webImportPrelude = (host: string): OpeningPrelude => ({
  kind: 'web-import',
  milestones: [
    { name: 'page-captured', defaultMs: 8000 },
    { name: 'page-converted', defaultMs: 1500 },
    { name: 'page-written', defaultMs: 2500 },
  ],
  note: `Importing ${host}…`,
});

/**
 * Captures the page and writes it into the created file as one undo step:
 * the page frame, named after the host, goes beside whatever the file holds,
 * with every further root (a definition beside the page) at its offset from it.
 */
async function fillFromWebPage(
  target: string,
  render: (url: string) => Promise<CapturedPageSource>,
  documents: WorkspaceDocumentService,
  ref: WorkspaceRef,
  signal: AbortSignal | undefined,
): Promise<void> {
  const opening = workspaceViewIdentity(ref.workspaceId, ref).key;
  beginOpening(opening, { prelude: webImportPrelude(pageHost(target)) });
  try {
    await writeWebPage(target, render, documents, ref, signal, opening);
  } catch (error) {
    abandonOpening(opening, { prelude: true });
    throw error;
  }
}

async function writeWebPage(
  target: string,
  render: (url: string) => Promise<CapturedPageSource>,
  documents: WorkspaceDocumentService,
  ref: WorkspaceRef,
  signal: AbortSignal | undefined,
  opening: string,
): Promise<void> {
  const source = await render(target);
  markOpening(opening, 'page-captured');
  // Lower the captured tree into the shared source-IR (content-addressed
  // image assets + a validated, parents-first node graph + warnings) in the
  // background, then rebuild its text bodies here a slice at a time.
  const converted = await convertCapturedPageInBackground(
    { source },
    { slices: MAIN_THREAD_WRITE_SLICES, signal },
  );
  if (!converted.ok) throw new InvalidCapturedPageError();
  markOpening(opening, 'page-converted');
  const opened = await documents.open(ref, new AbortController().signal);
  try {
    const page = opened.doc.getPages()[0];
    const ir = placeSourceImportAt(
      converted.ir,
      page ? placeRightOfContent(page.sceneGraph) : { x: 0, y: 0 },
      pageHost(target),
    );
    await finalizeSourceImport(opened.doc, ir, {
      label: 'Import web page',
      renamePages: false,
      slices: MAIN_THREAD_WRITE_SLICES,
    });
  } finally {
    await opened.close();
  }
  // Closed first: the file's own opening then takes the bar over.
  markOpening(opening, 'page-written');
  observeImportWarnings('web', [
    ...converted.warnings.map((w) => ({ kind: w.code ?? 'capture' })),
    ...converted.ir.warnings.map((w) => ({ kind: w.feature })),
  ]);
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
