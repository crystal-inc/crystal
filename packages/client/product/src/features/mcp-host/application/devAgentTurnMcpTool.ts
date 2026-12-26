import { z } from 'zod/v4';
import { mcpToolDescriptor } from '@repo/api-contracts/mcp-host/tool-descriptor';
import {
  buildMcpToolResult,
  McpToolError,
} from '@repo/api-contracts/mcp-host/relay';
import {
  AGENT_MESSAGE_MAX_CHARS,
  type AgentEditorContext,
  type AgentSessionModelOption,
} from '@repo/api-contracts';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { chooseAgentTaskModel } from '@/features/agent/application/agentTask';
import {
  captureAgentChatLaunch,
  startAgentChat,
} from '@/features/agent/application/startAgentChat';
import { WorkspaceEditDeniedError } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { parseToolInput, type EditorMcpTool } from './editorMcpTools';

/**
 * Development builds only: production code names it only behind
 * `import.meta.env.DEV`, so it never reaches a shipped bundle.
 */
export const DEV_AGENT_TURN_TOOL_NAME = 'dev_agent_turn';

export interface DevAgentTurnDeps {
  /** The file open in the editor: the one a turn can start on. */
  readonly documentId: string;
  readonly service: AgentSessionService;
  /** The page and selection the panel would send with the message. */
  readEditorContext(): AgentEditorContext;
  /** What the panel waits for before its first message (the document's sync). */
  waitForReady?(documentId: string): Promise<void>;
}

/**
 * Start an in-app agent turn as the AI panel starts one, so the eval runner can drive the
 * desktop app's own agent by script: a new chat on the panel's default model (or the one
 * named), or a follow-up in a chat. It answers once the turn is admitted, not when it ends.
 */
export function createDevAgentTurnMcpTool(
  deps: DevAgentTurnDeps,
): EditorMcpTool {
  // Built here, not at module level, so a production bundle that never calls it drops it all.
  const id = z.string().min(1).max(256);
  const input = z.strictObject({
    fileId: id
      .optional()
      .describe(
        'The file to run on. Another file of the library is opened in the editor first (the call answers file-opening; call again once it shows).',
      ),
    message: z
      .string()
      .min(1)
      .refine((text) => [...text].length <= AGENT_MESSAGE_MAX_CHARS)
      .describe('What the user sends in the AI panel.'),
    sessionId: id
      .optional()
      .describe('Send a follow-up in this chat instead of starting a new one.'),
    model: id
      .optional()
      .describe(
        'Model id for a new chat; default: the one a new chat in the panel starts with.',
      ),
  });
  return {
    descriptor: mcpToolDescriptor(
      DEV_AGENT_TURN_TOOL_NAME,
      'Development only. Start an in-app agent turn on the open file as the AI panel does: a new chat, or a follow-up with sessionId. Answers { sessionId, turnId } at once; the turn runs on.',
      input,
      false,
    ),
    async execute(raw, context) {
      const request = parseToolInput(input, raw);
      const { documentId, service } = deps;
      // The library host opens another file (`withMcpFiles`); a host without one cannot.
      if (request.fileId !== undefined && request.fileId !== documentId)
        throw new McpToolError(
          `open-file-only: ${DEV_AGENT_TURN_TOOL_NAME} runs on the file open in Crystal (${documentId}); open ${request.fileId} there, or call without fileId.`,
        );
      if (request.sessionId && request.model)
        throw new McpToolError(
          'invalid-input: model picks a new chat’s model; a follow-up keeps its chat’s.',
        );
      let launch: ReturnType<typeof captureAgentChatLaunch>;
      try {
        launch = captureAgentChatLaunch(service, documentId);
      } catch (error) {
        if (error instanceof WorkspaceEditDeniedError)
          throw new McpToolError(
            'editor-closed: this file is no longer open for editing in Crystal.',
          );
        throw error;
      }
      await deps.waitForReady?.(documentId);
      context.signal.throwIfAborted();
      const editorContext = deps.readEditorContext();
      if (request.sessionId) {
        const { turnId } = await launch.sendMessage({
          documentId,
          sessionId: request.sessionId,
          text: request.message,
          editorContext,
        });
        return buildMcpToolResult({ sessionId: request.sessionId, turnId });
      }
      const model = await pickModel(service, documentId, request.model);
      const started = await startAgentChat(
        service,
        { documentId, model, text: request.message, editorContext },
        launch,
      );
      return buildMcpToolResult({ ...started, modelId: model.id });
    },
  };
}

async function pickModel(
  service: AgentSessionService,
  documentId: string,
  named: string | undefined,
): Promise<AgentSessionModelOption> {
  if (named === undefined) {
    const model = await chooseAgentTaskModel(service, documentId);
    if (!model)
      throw new McpToolError(
        'no-model: no agent model is available for this file right now.',
      );
    return model;
  }
  const available = (await service.listModels(documentId)).models.filter(
    (model) => model.availability === 'available',
  );
  const model = available.find((candidate) => candidate.id === named);
  if (!model)
    throw new McpToolError(
      `unknown-model: ${named} is not available. Available: ${available.map((candidate) => candidate.id).join(', ') || 'none'}.`,
    );
  return model;
}
