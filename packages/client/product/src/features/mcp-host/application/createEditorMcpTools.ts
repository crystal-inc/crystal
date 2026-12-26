import { McpToolError } from '@repo/api-contracts/mcp-host/relay';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  assertWorkspaceCanEdit,
  WorkspaceEditDeniedError,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import type { EditorMcpTool } from './editorMcpTools';
import { createExportMcpTool } from './exportMcpTool';
import { createNavigateMcpTool } from './navigateMcpTool';
import { createCommentsMcpTool } from './commentsMcpTool';
import {
  createDevAgentTurnMcpTool,
  type DevAgentTurnDeps,
} from './devAgentTurnMcpTool';

export interface EditorMcpToolsDeps {
  readonly document: WorkspaceDoc;
  /** The canvas the user sees; the view tool needs it, an export draws from it when it can. */
  readonly session: CanvasSession | null;
  /** The in-app agent, for the development-only tool that starts its turns. */
  readonly agent?: Omit<DevAgentTurnDeps, 'documentId'>;
}

/**
 * The editor-side MCP tools this host can actually run, for one open document.
 * A tool whose capability is missing here is left out of the catalog rather
 * than offered and refused.
 */
export function createEditorMcpTools({
  document,
  session,
  agent,
}: EditorMcpToolsDeps): EditorMcpTool[] {
  const assertCanEdit = () => {
    if (document.ydoc.isDestroyed)
      throw new McpToolError('editor-closed: the document closed.');
    try {
      assertWorkspaceCanEdit(document);
    } catch (error) {
      if (error instanceof WorkspaceEditDeniedError)
        throw new McpToolError(
          'read-only: this account can view but not edit the document.',
        );
      throw error;
    }
  };
  // Export reads the document, never what is on screen; navigate drives the canvas itself.
  const tools: EditorMcpTool[] = [createExportMcpTool({ document, session })];
  if (session) tools.push(createNavigateMcpTool(session));
  // The compact document store does not carry comments yet.
  if (document.backend !== 'compact')
    tools.push(createCommentsMcpTool(document, assertCanEdit));
  // Eval runners drive the in-app agent through it; a production build never offers it.
  if (import.meta.env.DEV && agent)
    tools.push(
      createDevAgentTurnMcpTool({ ...agent, documentId: document.id }),
    );
  return tools;
}
