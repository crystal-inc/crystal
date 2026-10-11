import {
  serializeNodesToHtml,
  HtmlExportLimitError,
  type HtmlExportWarning,
} from '@repo/engine/html-export';
import type { OperationResult } from '@repo/workspace/operations';
import type { CanvasSession } from '../workspace/canvasSession';
import { notify } from '@repo/ui-kit/feedback/notify';
import { requireGraph } from '../stores/scene';
import { getCurrentDoc } from '../engine/currentDoc';
import { svgExportSceneContext } from './svgExportSceneContext';
import { createHtmlExportResources } from '@/features/html-export/createHtmlExportResources';
import { getClientHost } from '@/platform/clientHostRegistry';

export interface OpenNodesInBrowserInput {
  readonly nodeIds: readonly string[];
  readonly maxBytes?: number;
}

export interface HtmlPreviewPayload {
  readonly html: string;
  readonly warnings: readonly HtmlExportWarning[];
}

/** A read-only local snapshot; opening remains in the user gesture before the first await. */
export async function openNodesInBrowser(
  input: OpenNodesInBrowserInput,
  canvas?: CanvasSession,
): Promise<OperationResult<HtmlPreviewPayload>> {
  try {
    const preview = getClientHost().htmlPreview;
    if (!preview)
      throw new Error('Open in browser is unavailable on this platform.');
    const graph = canvas?.binding.getGraph() ?? requireGraph();
    const doc = canvas?.document ?? getCurrentDoc();
    const name =
      input.nodeIds.length === 1
        ? (graph.getNode(input.nodeIds[0]!)?.name ?? 'export')
        : 'selection';
    const result = serializeNodesToHtml(graph, input.nodeIds, {
      title: name,
      resources: createHtmlExportResources(doc, {
        maxResourceBytes: input.maxBytes,
      }),
      scene: svgExportSceneContext(doc, graph),
      maxBytes: input.maxBytes,
    });
    if (!result.ok) {
      const message =
        ('detail' in result.error ? result.error.detail : undefined) ??
        'Could not open frame in browser';
      notify(message, { error: true });
      return {
        ok: false,
        error: {
          code:
            result.error.kind === 'resource-limit'
              ? 'preview-resource-limit'
              : 'preview-failed',
          message,
        },
      };
    }
    // Everything before this call is synchronous, including embedded resource reads.
    await preview.open(result.html);
    if (result.warnings.length) {
      const first = result.warnings[0]!;
      notify(
        `Opened preview with ${result.warnings.length} warning${result.warnings.length === 1 ? '' : 's'}: ${first.detail}`,
      );
    }
    return {
      ok: true,
      data: { html: result.html, warnings: result.warnings },
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'Could not open frame in browser';
    notify(message, { error: true });
    return {
      ok: false,
      error: {
        code:
          error instanceof HtmlExportLimitError
            ? 'preview-resource-limit'
            : 'preview-failed',
        message,
      },
    };
  }
}
