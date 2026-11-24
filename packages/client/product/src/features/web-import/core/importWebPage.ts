/**
 * Import a live URL into a brand-new workspace.
 *
 * Orchestrates the v1 web-import flow: capture the URL → convert the layer tree
 * to engine nodes → drop them into a fresh `WorkspaceDoc`. Like the existing
 * import flow, each import spawns one new workspace (named after the URL host);
 * the caller navigates to the returned `workspaceId`.
 *
 * The capture step is injectable (`deps.render`) so tests run without a network
 * round-trip; production defaults to the typed oRPC capture client.
 */
import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import type { CaptureResult } from '@repo/api-contracts';
import type { WorkspaceCatalog, WorkspaceLocation } from '@repo/workspace';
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
  /** Human-readable notes about anything imperfect about the import — the
   *  server's capture diagnostics merged with the client-side conversion
   *  fidelity warnings. Empty when the import was clean. */
  warnings: string[];
  /** Release the held warm doc if the user ABANDONS the import (cancel/close
   *  without opening the workspace). Skip it when navigating — the editor's open
   *  releases via the handoff claim. Idempotent. */
  dispose: () => void;
}

function workspaceNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname;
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

  const result = await render(target);
  deps.assertCurrent?.();
  deps.hosted?.runtime.scope.assertActive();
  deps.hosted?.runtime.scope.assertActive();
  // Lower the captured tree into the shared source-IR: content-addressed image
  // assets + a validated, parents-first node graph + unified warnings.
  const ir = await convertWebLayersToSourceIR(result.layerTree, {
    resolveFontFamily: resolveAvailableFontFamily,
  });

  // Fonts are not loaded here: the imported text's families live on the doc's
  // text nodes, and the workspace-open boot (`bootstrapDocumentFonts`) scans +
  // loads them — same flow as any other workspace open.

  // Open a fresh workspace and finalize the IR into it as one atomic action
  // (validate → stage assets → insert nodes). The shared helper owns the
  // new-workspace lifecycle (canonical id + pooled open + catalog registration + warm
  // handoff to the editor's open).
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
    workspaceName: workspaceNameFromUrl(target),
    populate: async (doc) => {
      await finalizeSourceImport(doc, ir, { label: 'Import web page' });
    },
  });

  // Server diagnostics first (they describe the capture), then the client-side
  // conversion fidelity warnings (the IR's normalized reasons).
  const warnings = [
    ...result.warnings.map((w) => w.message),
    ...ir.warnings.map((w) => w.reason),
  ];

  observeImportWarnings('web', [
    ...result.warnings.map((w) => ({ kind: w.code ?? 'capture' })),
    ...ir.warnings.map((w) => ({ kind: w.feature })),
  ]);
  return { workspaceId, warnings, dispose, committed };
}
