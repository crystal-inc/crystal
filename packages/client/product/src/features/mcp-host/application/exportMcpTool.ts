import {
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
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  produceExport,
  type ProducedExport,
} from '@/features/editor/core/operations/runExport';
import type { SaveResult } from '@/platform';
import { saveFile } from '@/platform/saveFile';
import {
  jsonResult,
  parseToolInput,
  type EditorMcpTool,
} from './editorMcpTools';

export interface ExportMcpToolDeps {
  readonly session: CanvasSession;
  readonly produce?: typeof produceExport;
  readonly save?: (
    data: string | Uint8Array,
    filename: string,
    mimeType: string,
  ) => Promise<SaveResult>;
}

const HINTS: Readonly<Record<string, string>> = {
  'export-resource-limit': 'Lower scale, use jpg, or export a smaller element.',
  'renderer-unavailable':
    'The canvas renderer is not ready; try again once the editor shows the page.',
  'no-node': 'Check the id with read.',
};

/**
 * Crystal's own export (`produceExport`, the export panel's pipeline and its
 * resource limits) for an MCP agent. Nothing is written to the document. Inline
 * results are bounded so a call always fits the relay: images by bytes, SVG
 * markup by characters; PDF, which is neither, is only ever saved.
 */
export function createExportMcpTool(deps: ExportMcpToolDeps): EditorMcpTool {
  const produce = deps.produce ?? produceExport;
  const save = deps.save ?? saveFile;
  const { session } = deps;
  return {
    descriptor: EXPORT_TOOL,
    async execute(input, context) {
      const request = parseToolInput(ExportInputSchema, input);
      const destination =
        request.destination ?? (request.format === 'pdf' ? 'save' : 'inline');
      if (request.format === 'pdf' && destination === 'inline')
        throw new McpToolError(
          'pdf-inline: a PDF cannot be returned inline. Pass destination "save", or export png/svg to inspect it.',
        );
      if (session.signal.aborted || !session.binding.isCurrent())
        throw new McpToolError('editor-closed: this canvas is not shown.');
      const doc = session.document;
      const graph = session.binding.getGraph();
      const nodeIds = request.pageId
        ? pageRoots(request.pageId)
        : request.nodeIds!;
      for (const nodeId of nodeIds) {
        if (graph.getNode(nodeId)) continue;
        const owner = doc
          .getPages()
          .find((page) => page.sceneGraph.getNode(nodeId));
        throw new McpToolError(
          !owner
            ? `missing-node: ${nodeId} does not exist in this document.`
            : doc.getUserPages().includes(owner)
              ? `not-on-shown-page: ${nodeId} is on page ${owner.name} (${owner.id}). Call navigate with that pageId, then export again.`
              : `internal-page: ${nodeId} is on an internal page (${owner.name}) that is not shown to the user.`,
        );
      }

      const produced: { nodeId: string; name: string; file: ProducedExport }[] =
        [];
      for (const nodeId of nodeIds) {
        context.signal.throwIfAborted();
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
          session,
        );
        if (!result.ok)
          throw new McpToolError(
            `${result.error?.code ?? 'export-failed'}: ${result.error?.message ?? 'export failed'} for ${nodeId}.${hint(result.error?.code)}`,
          );
        produced.push({
          nodeId,
          name: graph.getNode(nodeId)?.name ?? nodeId,
          file: result.data!,
        });
      }

      const files: ExportedFile[] = [];
      const content: McpContent[] = [];
      let imageBytes = 0;
      for (const { nodeId, name, file } of produced) {
        const byteLength = file.bytes?.byteLength ?? file.svg!.length;
        const base: Omit<ExportedFile, 'delivered'> = {
          nodeId,
          name,
          filename: file.filename,
          format: request.format,
          byteLength,
          approximations: file.report.outcomes.filter(
            (outcome) => outcome.kind !== 'vector',
          ).length,
        };
        if (destination === 'save') {
          files.push({ ...base, delivered: 'saved' });
          continue;
        }
        if (file.svg !== undefined) {
          if (file.svg.length > EXPORT_TOOL_LIMITS.maxSvgChars)
            throw new McpToolError(
              `too-large: the SVG of ${nodeId} is ${file.svg.length} characters (inline limit ${EXPORT_TOOL_LIMITS.maxSvgChars}). Export a smaller element, use png, or pass destination "save".`,
            );
          files.push({ ...base, delivered: 'svg-text' });
          content.push({ type: 'text', text: file.svg });
          continue;
        }
        const bytes = file.bytes!;
        imageBytes += bytes.byteLength;
        if (
          bytes.byteLength > EXPORT_TOOL_LIMITS.maxImageBytes ||
          imageBytes > EXPORT_TOOL_LIMITS.maxTotalImageBytes
        )
          throw new McpToolError(
            `too-large: the ${request.format.toUpperCase()} images exceed the inline limit (${EXPORT_TOOL_LIMITS.maxImageBytes} bytes each, ${EXPORT_TOOL_LIMITS.maxTotalImageBytes} per call). Lower scale, use jpg, export fewer elements, or pass destination "save".`,
          );
        files.push({ ...base, delivered: 'image' });
        const url = encodeImageDataUrl(bytes);
        content.push({
          type: 'image',
          mimeType: file.mimeType,
          data: url.slice(url.indexOf(',') + 1),
        });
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
      return jsonResult(result, content);
    },
  };

  function pageRoots(pageId: string): readonly string[] {
    const page = session.document.getPage(pageId);
    if (!page)
      throw new McpToolError(`missing-page: page ${pageId} does not exist.`);
    if (page.sceneGraph !== session.binding.getGraph())
      throw new McpToolError(
        `not-on-shown-page: page ${page.name} is not shown. Call navigate with pageId ${pageId}, then export again.`,
      );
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
