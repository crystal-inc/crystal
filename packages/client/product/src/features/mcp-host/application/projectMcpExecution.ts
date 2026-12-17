import { CODE_PROJECT_TOOL, CodeProjectInputSchema } from '@repo/api-contracts';
import {
  buildMcpToolResult,
  type McpExecutionPort,
} from '@repo/api-contracts/mcp-host/relay';
import type { LocalAiHost } from '@/platform';
import {
  parseToolInput,
  withEditorMcpTools,
  type EditorMcpTool,
} from './editorMcpTools';

/** Project operations stay in the authenticated desktop host; canvas calls keep their existing route. */
export function createProjectMcpTool(
  workspaceId: string,
  projects: Pick<LocalAiHost, 'codeProject'> | undefined,
): EditorMcpTool | undefined {
  if (!projects?.codeProject) return undefined;
  const execute = projects.codeProject.bind(projects);
  return {
    descriptor: CODE_PROJECT_TOOL,
    fallbackError: 'storage-failed: local project request failed',
    async execute(input, context) {
      const result = await execute(
        workspaceId,
        parseToolInput(CodeProjectInputSchema, input),
        crypto.randomUUID(),
        context.signal,
      );
      return buildMcpToolResult(result);
    },
  };
}

export function withProjectMcpExecution(
  base: McpExecutionPort,
  workspaceId: string,
  projects: Pick<LocalAiHost, 'codeProject'> | undefined,
): McpExecutionPort {
  return withEditorMcpTools(base, [
    createProjectMcpTool(workspaceId, projects),
  ]);
}
