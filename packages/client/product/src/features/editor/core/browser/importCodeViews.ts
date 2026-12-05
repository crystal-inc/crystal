import {
  type BrowserImportViews,
  type BrowserImportedView,
} from '@repo/api-contracts';
import { LOCAL_AGENT_EDITOR_TIMEOUTS } from '@repo/api-contracts/local-ai/helper';
import { sha256 } from '@repo/shared';
import type { WorkspaceDoc } from '@repo/workspace';
import { z } from 'zod/v4';
import type { BrowserHost } from '@/platform';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import { awaitWorkspaceActionsIdle } from '../workspace/workspaceActions';
import type { CanvasSession } from '../workspace/canvasSession';
import { insertCapturedLayers } from '../operations/insertCapturedLayers';
import { decodeBrowserCapture } from './captureFromBrowser';
import { decodeCodeViewArtifact } from './decodeCodeViewArtifact';

const importReceipt = z.strictObject({
  requestDigest: z.string(),
  pageId: z.string(),
  views: z.record(z.string(), z.array(z.string().min(1)).min(1)),
});

// Duplicate deliveries share an admission queue per document and operation ID.
// The next delivery can continue any views that the first did not finish.
const activeImports = new WeakMap<
  WorkspaceDoc,
  Map<string, Promise<BrowserImportedView[]>>
>();

function summarizeWarnings(warnings: readonly string[]): string[] {
  return [...new Set(warnings)]
    .slice(0, 12)
    .map((entry) => entry.slice(0, 256));
}

function captureWarnings(warnings: readonly unknown[]): string[] {
  return warnings.flatMap((warning) => {
    if (typeof warning === 'string') return [warning];
    if (typeof warning === 'object' && warning !== null && 'code' in warning)
      return [String(warning.code)];
    return [];
  });
}

async function decodeView(
  view: Exclude<BrowserImportViews['views'][number], { error: string }>,
  browser: Pick<BrowserHost, 'captureImportView'>,
  signal: AbortSignal,
) {
  if ('artifact' in view)
    return decodeCodeViewArtifact(view.artifact, view.name);
  if (!browser.captureImportView)
    return {
      ok: false as const,
      message: 'This editor cannot capture a browser preview.',
    };
  const result = await browser.captureImportView(view, signal);
  if (!result.ok) return { ok: false as const, message: result.message };
  signal.throwIfAborted();
  const converted = await decodeBrowserCapture(result, view.name);
  return converted.ok
    ? {
        ...converted,
        warnings: [...captureWarnings(result.warnings), ...converted.warnings],
      }
    : converted;
}

/** A batch borrows the canvas and page that were active when the agent submitted it. */
export async function importCodeViews(
  views: BrowserImportViews['views'],
  browser: Pick<BrowserHost, 'captureImportView'>,
  canvas: CanvasSession,
  signal: AbortSignal,
  operationId: string,
): Promise<BrowserImportedView[]> {
  const binding = canvas.binding;
  const graph = binding.getGraph();
  const pageId = binding.getPage().id;
  const document = canvas.document;
  const receiptKey = `code-view-import:${sha256(operationId)}`;
  const requestDigest = sha256(JSON.stringify(views));
  const lifetime = AbortSignal.any([signal, binding.signal]);
  // Leave time for the native guest to close before the helper's deadline.
  const budget = AbortSignal.timeout(
    LOCAL_AGENT_EDITOR_TIMEOUTS.importCodeViewsMs - 45_000,
  );
  const active = AbortSignal.any([lifetime, budget]);
  function readReceipt() {
    const raw = document.readOperationReceipt(receiptKey);
    if (raw === undefined) return;
    const receipt = importReceipt.parse(raw);
    if (receipt.requestDigest !== requestDigest)
      throw new Error('This operation ID already identifies another import.');
    if (receipt.pageId !== pageId)
      throw new Error('Open the original import canvas and retry.');
    return receipt;
  }
  function assertTarget() {
    active.throwIfAborted();
    assertWorkspaceCanEdit(canvas.document);
    if (!binding.isCurrent() || binding.getGraph() !== graph)
      throw new Error(
        'The canvas page changed. Open the import canvas and retry.',
      );
  }
  async function runBatch(): Promise<BrowserImportedView[]> {
    // One capture at a time leaves room for the user's browser and keeps placement ordered.
    const results: BrowserImportedView[] = [];
    for (const [index, view] of views.entries()) {
      const identity =
        'url' in view
          ? { name: view.name, url: view.url }
          : { name: view.name };
      const sourceWarnings = 'warnings' in view ? (view.warnings ?? []) : [];
      try {
        // A receipt staged by another request becomes replayable after it commits.
        await awaitWorkspaceActionsIdle(document);
        assertTarget();
        const previous = readReceipt()?.views[index];
        if (previous) {
          results.push({
            ...identity,
            status: 'imported',
            rootIds: previous,
            warnings: summarizeWarnings(sourceWarnings),
          });
          continue;
        }
        const converted =
          'error' in view
            ? { ok: false as const, message: view.error }
            : await decodeView(view, browser, active);
        assertTarget();
        if (!converted.ok) {
          results.push({
            ...identity,
            status: 'failed',
            reason: converted.message.slice(0, 256),
          });
          continue;
        }
        let warnings = summarizeWarnings([
          ...sourceWarnings,
          ...converted.warnings,
        ]);
        const rootIds = await insertCapturedLayers(canvas, converted.ir, {
          signal: active,
          reveal: false,
          replay: {
            read() {
              const roots = readReceipt()?.views[index];
              if (roots) warnings = summarizeWarnings(sourceWarnings);
              return roots;
            },
            record(rootIds) {
              // Preview addresses, labels and diagnostics can contain local source data.
              document.stageOperationReceiptForAtomic(receiptKey, {
                pageId,
                requestDigest,
                views: {
                  ...readReceipt()?.views,
                  [index]: [...rootIds],
                },
              });
            },
          },
        });
        if (!rootIds.length) {
          results.push({
            ...identity,
            status: 'failed',
            reason: 'No editable layers were inserted.',
          });
          continue;
        }
        results.push({
          ...identity,
          status: 'imported',
          rootIds: [...rootIds],
          warnings,
        });
      } catch (error) {
        lifetime.throwIfAborted();
        results.push({
          ...identity,
          status: 'failed',
          reason: budget.aborted
            ? 'This batch ran out of time. Retry this view in a smaller batch.'
            : error instanceof Error
              ? error.message.slice(0, 256)
              : 'The view could not be imported.',
        });
      }
    }
    return results;
  }

  const pending = activeImports.get(document) ?? new Map();
  activeImports.set(document, pending);
  const prior = pending.get(receiptKey);
  const operation = Promise.resolve(prior).then(runBatch, runBatch);
  pending.set(receiptKey, operation);
  try {
    return await operation;
  } finally {
    if (pending.get(receiptKey) === operation) pending.delete(receiptKey);
    if (pending.size === 0) activeImports.delete(document);
  }
}
