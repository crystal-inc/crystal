import { McpToolError } from '@repo/api-contracts/mcp-host/relay';
import {
  NAVIGATE_TOOL,
  NAVIGATE_TOOL_LIMITS,
  NavigateInputSchema,
  type NavigateResult,
} from '@repo/api-contracts/mcp-host/editor-tools';
import { getUnionWorldBounds, type ViewportState } from '@repo/engine/geometry';
import { nodeSceneTargets } from '@repo/engine/scene';
import type { WorkspacePage } from '@repo/workspace';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { focusNodes } from '@/features/editor/core/operations/interactive/focusNodes';
import { focusBounds } from '@/features/editor/core/operations/interactive/focusBounds';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { getCanvasVisibleRect } from '@/features/editor/core/stores/canvasViewportSize';
import {
  jsonResult,
  parseToolInput,
  type EditorMcpTool,
} from './editorMcpTools';

const LISTED_MISSING = 10;

/**
 * The user's view of one canvas, driven by an MCP agent: the page it shows,
 * its selection and its camera. Framing measures the geometry the canvas
 * DRAWS (layout, previews, measured instances) whenever the canvas shows the
 * page; it never writes the document.
 */
export function createNavigateMcpTool(session: CanvasSession): EditorMcpTool {
  const doc = session.document;
  const ports = session.binding.state;
  const activePage = (): WorkspacePage | undefined => {
    const id = ports.page.getState().activePageId;
    return id ? doc.getPage(id) : undefined;
  };
  return {
    descriptor: NAVIGATE_TOOL,
    async execute(input, context) {
      const request = parseToolInput(NavigateInputSchema, input);
      if (session.signal.aborted || !session.binding.isCurrent())
        throw new McpToolError('editor-closed: this canvas is not shown.');
      context.signal.throwIfAborted();
      // Only pages a user works on can be shown; a library page is internal.
      const pages = doc.getUserPages();
      const named = [
        ...(request.select ?? []),
        ...(Array.isArray(request.zoomTo) ? request.zoomTo : []),
      ];
      const owners = new Set<WorkspacePage>();
      const missing: string[] = [];
      for (const id of new Set(named)) {
        const owner = doc
          .getPages()
          .find((page) => page.sceneGraph.getNode(id));
        if (owner && !pages.includes(owner))
          throw new McpToolError(
            `internal-page: ${id} is on an internal page (${owner.name}) that is not shown to the user.`,
          );
        if (owner) owners.add(owner);
        else missing.push(id);
      }
      if (missing.length > 0)
        throw new McpToolError(
          `missing-nodes: ${missing.slice(0, LISTED_MISSING).join(', ')}${missing.length > LISTED_MISSING ? ` and ${missing.length - LISTED_MISSING} more` : ''} not found in this document.`,
        );
      if (owners.size > 1)
        throw new McpToolError(
          `pages-differ: the elements are on ${owners.size} pages (${[...owners].map((page) => page.name).join(', ')}); select or frame one page's elements at a time.`,
        );
      const nodePage = [...owners][0];
      const requested = request.pageId
        ? pages.find((page) => page.id === request.pageId)
        : undefined;
      if (request.pageId && !requested)
        throw new McpToolError(
          `missing-page: page ${request.pageId} does not exist. Pages: ${pages.map((page) => `${page.name} (${page.id})`).join(', ')}.`,
        );
      if (requested && nodePage && requested !== nodePage)
        throw new McpToolError(
          `pages-differ: the elements are on page ${nodePage.name} (${nodePage.id}), not ${requested.name}.`,
        );
      const target = requested ?? nodePage;
      if (target && activePage() !== target)
        ports.page.getState().setActivePageId(target.id);

      if (request.select) {
        if (request.select.length === 0) session.state.clearSelection();
        else session.state.select(nodeSceneTargets(request.select));
      }

      let framed: ViewportState | null = null;
      if (request.zoomTo !== undefined) {
        const page = activePage();
        const ids =
          request.zoomTo === 'selection'
            ? [...sceneSelectionNodeIds(ports.selection.getState().selection)]
            : request.zoomTo === 'page'
              ? [...(page?.sceneGraph.getRootIds() ?? [])]
              : request.zoomTo;
        if (ids.length === 0)
          throw new McpToolError(
            request.zoomTo === 'selection'
              ? 'nothing-to-frame: nothing is selected.'
              : 'nothing-to-frame: the page is empty.',
          );
        // The drawn geometry is the canvas's; it describes the page only once
        // the canvas has mounted it. Until then the page's own geometry frames.
        framed =
          page && ports.scene.getState().graph === page.sceneGraph
            ? focusNodes(ids, ports, session)
            : page
              ? frameStored(page, ids)
              : null;
      }
      return jsonResult(report(framed, request.zoomTo !== undefined));
    },
  };

  function frameStored(page: WorkspacePage, ids: readonly string[]) {
    const bounds = getUnionWorldBounds(page.sceneGraph, ids);
    return bounds ? focusBounds(bounds, ports) : null;
  }

  function report(framed: ViewportState | null, zoomRequested: boolean) {
    const page = activePage();
    const viewport = framed ?? ports.viewport.getState();
    const visible = getCanvasVisibleRect(ports.viewportSize);
    const result: NavigateResult = {
      page: page ? { id: page.id, name: page.name } : null,
      pages: doc
        .getUserPages()
        .slice(0, NAVIGATE_TOOL_LIMITS.maxPages)
        .map((entry) => ({ id: entry.id, name: entry.name })),
      selection: [
        ...sceneSelectionNodeIds(ports.selection.getState().selection),
      ].slice(0, NAVIGATE_TOOL_LIMITS.maxNodes),
      viewport: { x: viewport.x, y: viewport.y, scale: viewport.scale },
      visibleBounds:
        visible.width > 0 && visible.height > 0 && viewport.scale > 0
          ? {
              x: (visible.x - viewport.x) / viewport.scale,
              y: (visible.y - viewport.y) / viewport.scale,
              width: visible.width / viewport.scale,
              height: visible.height / viewport.scale,
            }
          : null,
      ...(zoomRequested ? { framed: framed !== null } : {}),
    };
    return result;
  }
}
