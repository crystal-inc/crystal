import {
  collectNavigateClosure,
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
import { nodeImageSources } from '@repo/engine/nodes';
import { createHtmlExportResources } from '@/features/html-export/createHtmlExportResources';
import { rasterizeProgramFills } from '@/features/html-export/rasterizeProgramFills';
import { loadHtmlImageSize } from '@/features/html-export/loadHtmlImageSize';
import type { BrowserHtmlDocument } from '@/platform/BrowserHost';
import { createBrowserPreviewDocument } from '@/features/html-export/browserPreviewDocument';
import { readBrowserPreviewTheme } from '@/features/html-export/browserPreviewTheme';

export interface OpenNodesInBrowserInput {
  readonly nodeIds: readonly string[];
  readonly openPreview: (document: BrowserHtmlDocument) => boolean;
  readonly maxBytes?: number;
}

export interface HtmlPreviewPayload {
  readonly html: string;
  readonly warnings: readonly HtmlExportWarning[];
}

/** Read-only conversion opened by the owning editor space in an embedded browser tab. */
export async function openNodesInBrowser(
  input: OpenNodesInBrowserInput,
  canvas?: CanvasSession,
): Promise<OperationResult<HtmlPreviewPayload>> {
  try {
    const graph = canvas?.binding.getGraph() ?? requireGraph();
    const doc = canvas?.document ?? getCurrentDoc();
    const name =
      input.nodeIds.length === 1
        ? (graph.getNode(input.nodeIds[0]!)?.name ?? 'export')
        : 'selection';
    // The serializer reads images synchronously; bring every image this page
    // draws into memory first, since some live outside the document.
    const images = new Map<string, Uint8Array>();
    const imageSizes = new Map<string, { width: number; height: number }>();
    if (doc) {
      const keys = new Set<string>();
      for (const node of graph.getAllNodes().values())
        for (const key of nodeImageSources(node)) keys.add(key);
      await Promise.all(
        [...keys].map(async (key) => {
          if (key.startsWith('data:')) return;
          const bytes = await doc.loadImage(key);
          if (bytes) images.set(key, bytes);
        }),
      );
    }
    // A browser cannot run a program: each program fill becomes a still of
    // its first frame, drawn ahead because the serializer reads synchronously.
    const additionalRoots = collectNavigateClosure(graph, input.nodeIds);
    const programFills = doc
      ? await rasterizeProgramFills(doc, graph, [
          ...input.nodeIds,
          ...additionalRoots,
        ])
      : new Map<string, string>();
    const sizeRequests = new Set<string>();
    const serialize = () =>
      serializeNodesToHtml(graph, input.nodeIds, {
        title: name,
        layout: 'responsive',
        resources: createHtmlExportResources(doc, {
          maxResourceBytes: input.maxBytes,
          images,
          imageSizes,
          onImageSizeRequested: (source) => sizeRequests.add(source),
          programFills,
        }),
        scene: svgExportSceneContext(doc, graph),
        maxBytes: input.maxBytes,
        behavior: {
          host: 'standalone',
          additionalRoots,
        },
      });
    let result = serialize();
    if (result.ok && sizeRequests.size > 0) {
      await Promise.all(
        [...sizeRequests].map(async (source) => {
          const size = await loadHtmlImageSize(doc, source, images.get(source));
          if (size) imageSizes.set(source, size);
        }),
      );
      result = serialize();
    }
    if (!result.ok) {
      const message =
        ('detail' in result.error ? result.error.detail : undefined) ??
        'Could not open frame in browser';
      notify(message, { severity: 'error' });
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
    const preview = createBrowserPreviewDocument({
      html: result.html,
      title: name,
      viewport: {
        width: result.viewport.width,
        height: Math.min(900, result.viewport.height),
      },
      theme: readBrowserPreviewTheme(),
      maxBytes: input.maxBytes,
    });
    if (!input.openPreview({ html: preview, title: name }))
      throw new Error('Could not open the built-in browser.');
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
    notify(message, { severity: 'error' });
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
