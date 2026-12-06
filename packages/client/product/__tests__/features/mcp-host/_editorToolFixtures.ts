import { createNode } from '@repo/engine/nodes';
import type { McpCallContext } from '@repo/api-contracts/mcp-host/relay';
import type { JsonObject } from '@repo/api-contracts/mcp-host/relay';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import type { EditorMcpTool } from '@/features/mcp-host/application/editorMcpTools';

export interface EditorToolFixture {
  doc: WorkspaceDoc;
  page: WorkspacePage;
  session: ReturnType<typeof createPageCanvasSession>['session'];
  dispose(): Promise<void>;
}

/** A real document and a real canvas session over its first page, measured at 1000 × 800. */
export async function openEditorToolFixture(): Promise<EditorToolFixture> {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const owned = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'mcp-test',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const ports = owned.session.binding.state;
  ports.page.getState().setActivePageId(page.id);
  ports.viewportSize.getState().setSize(1000, 800);
  const visible = { x: 0, y: 0, width: 1000, height: 800 };
  ports.viewportSize.getState().setVisible(visible, visible);
  return {
    doc,
    page,
    session: owned.session,
    async dispose() {
      owned.close();
      await doc.destroy();
    },
  };
}

export function addRect(
  page: WorkspacePage,
  id: string,
  transform: { x: number; y: number; width: number; height: number },
  name = id,
) {
  const node = { ...createNode('rect', { transform }), id, name };
  page.sceneGraph.addNode(node, null);
  return node;
}

export function callContext(connectionId = 'connection-a'): McpCallContext {
  return { connectionId, signal: new AbortController().signal };
}

/** Call a tool and return its structured result, failing loudly on an error result. */
export async function call(
  tool: EditorMcpTool,
  input: JsonObject,
  context: McpCallContext = callContext(),
) {
  const result = await tool.execute(input, context);
  if (result.isError)
    throw new Error(
      result.content[0]?.type === 'text' ? result.content[0].text : 'error',
    );
  return result;
}

/** The message a tool call fails with. */
export async function failure(
  tool: EditorMcpTool,
  input: JsonObject,
  context: McpCallContext = callContext(),
): Promise<string> {
  try {
    await tool.execute(input, context);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the call to fail');
}
