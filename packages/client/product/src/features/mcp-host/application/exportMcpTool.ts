import {
  buildMcpToolResult,
  McpToolError,
  type McpContent,
} from '@repo/api-contracts/mcp-host/relay';
import {
  EXPORT_TOOL,
  EXPORT_TOOL_LIMITS,
  ExportInputSchema,
  type ExportedFile,
  type ExportResult,
} from '@repo/api-contracts/mcp-host/editor-tools';
import { encodeImageDataUrl } from '@repo/shared';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  produceExport,
  type ProducedExport,
} from '@/features/editor/core/operations/runExport';
import type { SaveResult } from '@/platform';
import { saveFile } from '@/platform/saveFile';
import { parseToolInput, type EditorMcpTool } from './editorMcpTools';

export interface ExportMcpToolDeps {
  readonly document: WorkspaceDoc;
  /** The canvas showing this document, if any: a node on its page exports from what it draws. */
  readonly session: CanvasSession | null;
  readonly produce?: typeof produceExport;
  readonly save?: (
    data: string | Uint8Array,
    filename: string,
    mimeType: string,
  ) => Promise<SaveResult>;
}

const HINTS: Readonly<Record<string, string>> = {
  'export-resource-limit':
    'Lower scale, change the format, or export a smaller element.',
  'renderer-unavailable': 'The renderer is not ready; try again shortly.',
  'no-node': 'Check the id with read.',
};

/**
 * Crystal's own export (`produceExport`, the export panel's pipeline and its
 * resource limits) for an MCP agent, of any node of the document whatever the
 * user is looking at: a node on the page the canvas shows exports from what it
 * draws, any other from its page (`produceExport`'s page target). Nothing is
 * written to the document and no view changes. Inline results are bounded so a
 * call always fits the relay: images by bytes, SVG markup by characters; PDF,
 * which is neither, is only ever saved.
 */
export function createExportMcpTool(deps: ExportMcpToolDeps): EditorMcpTool {
  const produce = deps.produce ?? produceExport;
  const save = deps.save ?? saveFile;
  const { document: doc, session } = deps;
  return {
    descriptor: EXPORT_TOOL,
    async execute(input, context) {
      const request = parseToolInput(ExportInputSchema, input);
      const destination = request.destination ?? 'inline';
      if (doc.ydoc.isDestroyed)
        throw new McpToolError('editor-closed: the document closed.');
      const nodeIds = request.pageId
        ? pageRoots(request.pageId)
        : request.nodeIds!;
      const owners = new Map<string, WorkspacePage>();
      for (const nodeId of nodeIds) {
        const owner = doc
          .getPages()
          .find((page) => page.sceneGraph.getNode(nodeId));
        if (!owner)
          throw new McpToolError(
            `missing-node: ${nodeId} does not exist in this document.`,
          );
        owners.set(nodeId, owner);
      }

      const produced: { nodeId: string; name: string; file: ProducedExport }[] =
        [];
      for (const nodeId of nodeIds) {
        context.signal.throwIfAborted();
        const owner = owners.get(nodeId)!;
        const canvas = shownCanvas(owner);
        const result = await produce(
          {
            nodeId,
            setting: {
              format: request.format,
              scale: request.scale ?? 1,
              suffix: '',
              contentsOnly: request.contentsOnly ?? true,
            },
          },
          canvas,
          canvas
            ? {}
            : {
                page: {
                  doc,
                  graph: owner.sceneGraph,
                  signal: context.signal,
                },
              },
        );
        if (!result.ok)
          throw new McpToolError(
            `${result.error?.code ?? 'export-failed'}: ${result.error?.message ?? 'export failed'} for ${nodeId}.${hint(result.error?.code)}`,
          );
        produced.push({
          nodeId,
          name: owners.get(nodeId)!.sceneGraph.getNode(nodeId)?.name ?? nodeId,
          file: result.data!,
        });
      }

      const files: ExportedFile[] = [];
      const content: McpContent[] = [];
      let totalBytes = 0;
      for (const { nodeId, name, file } of produced) {
        // Every format is a file of bytes; SVG markup is its UTF-8 text.
        const bytes = file.bytes ?? new TextEncoder().encode(file.svg!);
        const byteLength = bytes.byteLength;
        const base: Omit<ExportedFile, 'delivered'> = {
          nodeId,
          name,
          filename: file.filename,
          format: request.format,
          byteLength,
          approximations: file.report.outcomes.filter(
            (outcome) => outcome.kind !== 'vector',
          ).length,
          ...omittedElements(file),
        };
        if (destination === 'save') {
          files.push({ ...base, delivered: 'saved' });
          continue;
        }
        totalBytes += byteLength;
        const image = request.format === 'png' || request.format === 'jpg';
        if (image && byteLength > EXPORT_TOOL_LIMITS.maxImageBytes)
          throw new McpToolError(
            `too-large: the ${request.format.toUpperCase()} of ${nodeId} is ${byteLength} bytes; an image a model sees is at most ${EXPORT_TOOL_LIMITS.maxImageBytes}. Lower scale, use jpg, or pass destination "save".`,
          );
        if (totalBytes > EXPORT_TOOL_LIMITS.maxTotalBytes)
          throw new McpToolError(
            `too-large: the ${request.format.toUpperCase()} files of this call reach ${totalBytes} bytes, over the ${EXPORT_TOOL_LIMITS.maxTotalBytes} one call returns. Export fewer elements per call, lower scale, or pass destination "save".`,
          );
        const url = encodeImageDataUrl(bytes);
        const data = url.slice(url.indexOf(',') + 1);
        // An image comes back viewable; every file is also kept as a file by the relay.
        if (image) {
          files.push({ ...base, delivered: 'image' });
          content.push({ type: 'image', mimeType: file.mimeType, data });
        } else {
          files.push({ ...base, delivered: 'file' });
          content.push({
            type: 'resource',
            resource: {
              uri: `crystal-export://${encodeURIComponent(file.filename).slice(0, 200)}`,
              mimeType:
                request.format === 'pdf' ? 'application/pdf' : 'image/svg+xml',
              blob: data,
            },
          });
        }
      }
      // Saved last, once every export succeeded: a refusal never leaves a partial set behind.
      if (destination === 'save') {
        for (const { file } of produced) {
          context.signal.throwIfAborted();
          const saved = await save(
            file.svg ?? file.bytes!,
            file.filename,
            file.mimeType,
          );
          if (saved !== 'saved')
            throw new McpToolError(
              saved === 'cancelled'
                ? `save-cancelled: the user cancelled saving ${file.filename}.`
                : `save-failed: ${file.filename} could not be saved.`,
            );
        }
      }
      const result: ExportResult = { files };
      return buildMcpToolResult(result, content);
    },
  };

  /** The canvas when it shows `page` now; it draws that page's nodes as the user sees them. */
  function shownCanvas(page: WorkspacePage): CanvasSession | undefined {
    return session &&
      !session.signal.aborted &&
      session.binding.isCurrent() &&
      session.binding.getGraph() === page.sceneGraph
      ? session
      : undefined;
  }

  function pageRoots(pageId: string): readonly string[] {
    const page = doc.getPage(pageId);
    if (!page)
      throw new McpToolError(`missing-page: page ${pageId} does not exist.`);
    const roots = page.sceneGraph.getRootIds();
    if (roots.length === 0)
      throw new McpToolError(`nothing-to-export: page ${page.name} is empty.`);
    if (roots.length > EXPORT_TOOL_LIMITS.maxTargets)
      throw new McpToolError(
        `too-many: page ${page.name} has ${roots.length} top-level elements (limit ${EXPORT_TOOL_LIMITS.maxTargets} per call). Pass nodeIds in batches.`,
      );
    return roots;
  }
}

function hint(code: string | undefined): string {
  const text = code ? HINTS[code] : undefined;
  return text ? ` ${text}` : '';
}

/** The elements a file leaves out, named so the agent can find and repair them. */
function omittedElements(file: ProducedExport): Pick<ExportedFile, 'omitted'> {
  const omitted = file.report.outcomes.flatMap((outcome) =>
    outcome.kind === 'omitted'
      ? [
          {
            nodeId: outcome.nodeId,
            reason: outcome.reason.detail ?? outcome.reason.code,
          },
        ]
      : [],
  );
  return omitted.length > 0 ? { omitted } : {};
}
