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
import { LANDING_WRITE_SLICES } from '@/features/editor/core/operations/landing/landingWriteSlices';
import { landOnCanvas } from '@/features/editor/core/operations/landing/landOnCanvas';
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import type { CaptureResult } from '@repo/api-contracts';
import type {
  WorkspaceCatalog,
  WorkspaceLocation,
  WorkspaceRef,
} from '@repo/workspace';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { movePageRootsTo } from '@/features/editor/core/operations/placement/movePageRootsTo';
import { placeRightOfContent } from '@/features/editor/core/operations/placement/placeRightOfContent';
import { runWebImportJob } from './webImportJobs';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';
import {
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
   *  passes its own (`nativeWebLayersRender`). */
  render?: (url: string) => Promise<WebLayersCapture>;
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
  const render =
    deps.render ??
    (deps.hosted
      ? (url: string) => {
          deps.hosted!.runtime.scope.assertActive();
          return createHostedCatalogApi(
            deps.hosted!.runtime.scope,
            deps.hosted!.origin,
          ).capture.renderWebLayers(createWebLayersCaptureRequest(url), {
            signal: deps.hosted!.runtime.scope.signal,
          });
        }
      : renderWebLayers);
  const target = normalizeImportUrl(url);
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
  runWebImportJob(workspaceId, () =>
    fillFromWebPage(target, render, deps.documents, ref),
  );
  // Warnings are not shown for a web import; they go to analytics only.
  return { workspaceId, warnings: [], dispose, committed };
}

/** Captures the page and inserts it into the created file as one action. */
async function fillFromWebPage(
  target: string,
  render: (url: string) => Promise<WebLayersCapture>,
  documents: WorkspaceDocumentService,
  ref: WorkspaceRef,
): Promise<void> {
  const result = await render(target);
  // Lower the captured tree into the shared source-IR: content-addressed image
  // assets + a validated, parents-first node graph + unified warnings.
  const ir = await convertWebLayersToSourceIR(result.layerTree, {
    resolveFontFamily: resolveAvailableFontFamily,
  });
  // Fonts load with the document: its open scans the text nodes' families.
  const opened = await documents.open(ref, new AbortController().signal);
  try {
    // The file is open, and may already hold work: land beside it, on the
    // first page as it is now, keeping that page's name.
    const graph = opened.doc.getPages()[0]?.sceneGraph;
    const page = ir.pages[0];
    const placed =
      graph && page
        ? {
            ...ir,
            pages: ir.pages.map((each, index) =>
              index === 0
                ? movePageRootsTo(page, placeRightOfContent(graph))
                : each,
            ),
          }
        : ir;
    const pageId = opened.doc.getPages()[0]?.id;
    const write = () =>
      finalizeSourceImport(opened.doc, placed, {
        label: 'Import web page',
        renamePages: false,
        slices: LANDING_WRITE_SLICES,
      });
    // On the open canvas the page lands hidden and shows at once, so the
    // import is done only when it is on screen.
    if (pageId) {
      const { settled } = await landOnCanvas(
        { pageId, label: 'Import web page' },
        write,
      );
      await settled;
    } else await write();
  } finally {
    await opened.close();
  }
  observeImportWarnings('web', [
    ...result.warnings.map((w) => ({ kind: w.code ?? 'capture' })),
    ...ir.warnings.map((w) => ({ kind: w.feature })),
  ]);
}
