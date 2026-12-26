import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentSessionModelOption } from '@repo/api-contracts';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { createEditorMcpTools } from '@/features/mcp-host/application/createEditorMcpTools';
import {
  createDevAgentTurnMcpTool,
  DEV_AGENT_TURN_TOOL_NAME,
  type DevAgentTurnDeps,
} from '@/features/mcp-host/application/devAgentTurnMcpTool';
import { openEditorDoc } from '../../_editorDoc';
import { call, failure } from './_editorToolFixtures';

const model = (id: string): AgentSessionModelOption =>
  ({
    id,
    displayName: id,
    executionLocation: 'device',
    availability: 'available',
    vision: true,
  }) as AgentSessionModelOption;

/** The agent session service is the boundary: the helper and the server sit behind it. */
function fakeService(models = [model('first'), model('second')]) {
  const createSession = vi.fn(async (input: { model: { id: string } }) => ({
    sessionId: `session-${input.model.id}`,
  }));
  const sendMessage = vi.fn(async () => ({ turnId: 'turn-1' }));
  const service = {
    listModels: async () => ({ models, diagnostics: [] }),
    listSessions: async () => [],
    captureLaunch: () => ({ createSession, sendMessage }),
  } as unknown as AgentSessionService;
  return { service, createSession, sendMessage };
}

const editorContext = { pageId: 'page-1', selectedIds: ['n1'] };
const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  vi.unstubAllEnvs();
});

async function openTool(overrides: Partial<DevAgentTurnDeps> = {}) {
  const editor = await openEditorDoc('dev-agent-turn');
  cleanups.push(editor.cleanup);
  const fake = fakeService();
  const deps: DevAgentTurnDeps = {
    documentId: editor.doc.id,
    service: fake.service,
    readEditorContext: () => editorContext,
    ...overrides,
  };
  return { ...fake, doc: editor.doc, tool: createDevAgentTurnMcpTool(deps) };
}

describe('dev_agent_turn', () => {
  it('starts a new chat on the open file with the message, on the panel’s default model, and answers its ids', async () => {
    const { tool, doc, createSession, sendMessage } = await openTool();
    const result = await call(tool, { message: 'Round every card corner' });
    expect(result.structuredContent).toEqual({
      sessionId: 'session-first',
      turnId: 'turn-1',
      modelId: 'first',
    });
    expect(createSession).toHaveBeenCalledWith({
      documentId: doc.id,
      model: expect.objectContaining({ id: 'first' }),
    });
    expect(sendMessage).toHaveBeenCalledWith({
      documentId: doc.id,
      sessionId: 'session-first',
      text: 'Round every card corner',
      editorContext,
    });
  });

  it('pins the named model, and refuses a model the catalog does not offer with the ones it does', async () => {
    const { tool, doc, createSession } = await openTool();
    const named = await call(tool, {
      message: 'x',
      model: 'second',
      fileId: doc.id,
    });
    expect(named.structuredContent).toMatchObject({ modelId: 'second' });
    expect(createSession).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: expect.objectContaining({ id: 'second' }),
      }),
    );
    const refused = await failure(tool, { message: 'x', model: 'gone' });
    expect(refused).toMatch(/^unknown-model: .*first, second/);
  });

  it('sends a follow-up in the named session without starting a new one', async () => {
    const { tool, doc, createSession, sendMessage } = await openTool();
    const result = await call(tool, {
      message: 'Now make it darker',
      sessionId: 'session-7',
    });
    expect(result.structuredContent).toEqual({
      sessionId: 'session-7',
      turnId: 'turn-1',
    });
    expect(createSession).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledWith({
      documentId: doc.id,
      sessionId: 'session-7',
      text: 'Now make it darker',
      editorContext,
    });
  });

  it('refuses a file other than the open one (the library host opens files, not the editor)', async () => {
    const { tool, createSession } = await openTool();
    expect(await failure(tool, { message: 'x', fileId: 'elsewhere' })).toMatch(
      /^open-file-only: /,
    );
    expect(createSession).not.toHaveBeenCalled();
  });

  it('refuses when its file is no longer the one open in the editor', async () => {
    const { tool, createSession } = await openTool();
    cleanups.splice(0).forEach((cleanup) => cleanup());
    expect(await failure(tool, { message: 'x' })).toMatch(/^editor-closed: /);
    expect(createSession).not.toHaveBeenCalled();
  });
});

describe('editor MCP catalog', () => {
  const names = async () => {
    const editor = await openEditorDoc('dev-agent-turn-catalog');
    cleanups.push(editor.cleanup);
    return createEditorMcpTools({
      document: editor.doc,
      session: null,
      agent: {
        service: fakeService().service,
        readEditorContext: () => editorContext,
      },
    }).map((tool) => tool.descriptor.name);
  };

  it('offers dev_agent_turn in development builds only', async () => {
    expect(await names()).toContain(DEV_AGENT_TURN_TOOL_NAME);
    vi.stubEnv('DEV', false);
    expect(await names()).not.toContain(DEV_AGENT_TURN_TOOL_NAME);
  });
});
