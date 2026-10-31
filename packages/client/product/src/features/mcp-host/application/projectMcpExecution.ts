import {
  CODE_PROJECT_TOOL,
  CodeProjectInputSchema,
  CodeProjectResultSchema,
} from '@repo/api-contracts';
import {
  toolError,
  type McpExecutionPort,
} from '@repo/api-contracts/mcp-host/relay';
import type { LocalAiHost } from '@/platform';

/** Project operations stay in the authenticated desktop host; canvas calls keep their existing route. */
export function withProjectMcpExecution(
  base: McpExecutionPort,
  workspaceId: string,
  projects: Pick<LocalAiHost, 'codeProject'> | undefined,
): McpExecutionPort {
  if (!projects?.codeProject) return base;
  const execute = projects.codeProject.bind(projects);
  return {
    ...base,
    async execute(name, input, context) {
      if (name === 'code_project') {
        try {
          const result = CodeProjectResultSchema.parse(
            await execute(
              workspaceId,
              CodeProjectInputSchema.parse(input),
              crypto.randomUUID(),
              context.signal,
            ),
          );
          return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
          };
        } catch (error) {
          return toolError(
            error instanceof Error
              ? error.message
              : 'storage-failed: local project request failed',
          );
        }
      }
      const result = await base.execute(name, input, context);
      if (
        name !== '__describe' ||
        result.isError ||
        !result.structuredContent ||
        !Array.isArray(result.structuredContent.tools)
      )
        return result;
      return {
        ...result,
        structuredContent: {
          ...result.structuredContent,
          tools: [...result.structuredContent.tools, CODE_PROJECT_TOOL],
        },
      };
    },
  };
}
