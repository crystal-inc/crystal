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
import { exportFilename } from './exportFilename';
import { createHtmlExportResources } from '@/features/html-export/createHtmlExportResources';
import { saveFile } from '@/platform/saveFile';

export interface RunHtmlExportInput {
  readonly nodeIds: readonly string[];
  readonly maxBytes?: number;
}

export interface HtmlExportPayload {
  readonly filename: string;
  readonly html: string;
  readonly warnings: readonly HtmlExportWarning[];
}

/** Read-only, renderer-independent export through the web/native save seam. */
export async function runHtmlExport(
  input: RunHtmlExportInput,
  canvas?: CanvasSession,
): Promise<OperationResult<HtmlExportPayload>> {
  try {
    const graph = canvas?.binding.getGraph() ?? requireGraph();
    const doc = canvas?.document ?? getCurrentDoc();
    const name =
      input.nodeIds.length === 1
        ? (graph.getNode(input.nodeIds[0]!)?.name ?? 'export')
        : 'selection';
    const filename = exportFilename(name, {
      format: 'html',
      scale: 1,
      suffix: '',
    });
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
        'HTML export failed';
      notify(message, { error: true });
      return {
        ok: false,
        error: {
          code:
            result.error.kind === 'resource-limit'
              ? 'export-resource-limit'
              : 'export-failed',
          message,
        },
      };
    }
    const save = await saveFile(result.html, filename, 'text/html');
    if (save !== 'saved')
      return {
        ok: false,
        error: {
          code: save === 'failed' ? 'save-failed' : 'save-cancelled',
          message: `HTML export ${save}`,
        },
      };
    if (result.warnings.length) {
      const first = result.warnings[0]!;
      notify(
        `Exported ${filename} with ${result.warnings.length} warning${result.warnings.length === 1 ? '' : 's'}: ${first.detail}`,
      );
    }
    return {
      ok: true,
      data: { filename, html: result.html, warnings: result.warnings },
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'HTML export failed';
    notify(message, { error: true });
    return {
      ok: false,
      error: {
        code:
          error instanceof HtmlExportLimitError
            ? 'export-resource-limit'
            : 'export-failed',
        message,
      },
    };
  }
}
