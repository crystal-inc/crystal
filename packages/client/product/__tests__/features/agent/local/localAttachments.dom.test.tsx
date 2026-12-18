import { bindLocalAgentTestDocument } from './_localAgentDocument';
import { RouterProvider } from '@/navigation/RouterProvider';
import { transferableAbortController } from 'node:util';
import { useRef, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import * as platform from '@/platform';
import { createProductServices } from '@/createProductServices';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentChatCore } from '@/features/agent/hooks/useAgentChatCore';
import { AgentChat } from '@/features/editor/ui/agent-chat';
import type { AiPromptEditorHandle } from '@/features/editor/ui/ai/composer/AiPromptEditor';
import { WorkspaceDocumentBindingProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { localAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { pickFiles } from '../../../_setup/clientHost';
import { fakeLocalAgentHost } from './_fakeLocalAgentHost';

vi.mock('@/features/editor/core/hooks', () => ({
  usePages: () => ({ activePageId: 'page' }),
  useSelectedIds: () => [],
  useSceneGraph: () => null,
  useSelectionActions: () => ({ setSelection: vi.fn() }),
}));
const releases: (() => void | Promise<void>)[] = [];
beforeEach(() => {
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
  document.elementFromPoint ??= () => null;
});
afterEach(async () => {
  cleanup();
  for (const release of releases.splice(0)) await release();
  setCurrentDoc(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Panel({ documentId }: { documentId: string }) {
  const chat = useAgentChatCore({
    documentId,
    sessionId: 'local-session',
    draftModelId: null,
    onOpenSession: () => {},
    onNewChat: () => {},
  });
  const ref = useRef<AiPromptEditorHandle>(null);
  return (
    <AgentChat.Provider
      value={{
        ...chat,
        actions: { ...chat.actions, zoomToFrame: () => {} },
        meta: { ...chat.meta, renderLookImage: () => null },
      }}
      composerRef={ref}
    >
      <AgentChat.Composer />
      <button
        onClick={() => chat.actions.attachLink('https://example.com/reference')}
      >
        Attach URL
      </button>
    </AgentChat.Provider>
  );
}

it.each(['free', 'pro'] as const)(
  '%s local composer stores picked PNG, pasted text and URL without hosted upload and reopens its readable image',
  async (edition) => {
    const documentId = `attachments-${edition}`;
    const doc = await WorkspaceTesting.open({ workspaceId: documentId });
    bindWorkspaceDocumentRef(doc, {
      workspaceId: documentId,
      origin: { kind: 'local', accountId: 'test-user', libraryId: 'library' },
    });
    setCurrentDoc(doc);
    const fake = fakeLocalAgentHost(documentId);
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      ),
      (char) => char.charCodeAt(0),
    );
    const files = [
      {
        name: 'picked.png',
        mediaType: 'image/png',
        toFile: async () =>
          new File([png], 'picked.png', { type: 'image/png' }),
      },
    ];
    const view = new AbortController();
    localAgentDocuments.retainEditor(doc, view.signal);
    releases.push(
      () => view.abort(),
      localAgentDocuments.register(bindLocalAgentTestDocument(doc), fake.host),
    );
    pickFiles.mockResolvedValue({ status: 'selected', files: [files[0]!] });
    const original = platform.getClientHost();
    vi.spyOn(platform, 'getClientHost').mockReturnValue({
      ...original,
      localAgent: fake.host,
      files: {
        ...original.files,
        pickFiles: vi.fn(async () => ({
          status: 'selected' as const,
          files: [files[0]!] as [platform.PickedFile],
        })),
      },
    });
    const network = vi.spyOn(globalThis, 'fetch');
    const calls: string[] = [];
    let sentIds: string[] = [];
    const uploaded = new Map<string, Uint8Array>();
    const uploadIds = new Map<string, string>();
    fake.host.fetch.mockImplementation(async (request: Request) => {
      const path = new URL(request.url).pathname;
      calls.push(path);
      if (request.method === 'PUT') {
        uploaded.set(
          path.split('/').pop()!,
          new Uint8Array(await request.arrayBuffer()),
        );
        return new Response(null, { status: 204 });
      }
      const procedure = path.split('/').pop();
      if (procedure === 'listModels')
        return Response.json({
          json: {
            models: [
              {
                id: 'device:claude-code:sonnet',
                displayName: 'Claude Code',
                executionLocation: 'device',
                availability: 'available',
                vision: true,
              },
            ],
          },
        });
      if (procedure === 'listSessions')
        return Response.json({
          json: {
            sessions: [
              {
                sessionId: 'local-session',
                documentId,
                model: {
                  id: 'device:claude-code:sonnet',
                  executionLocation: 'device',
                },
                title: null,
                lastTurn: null,
                createdAt: '2026-10-01T00:00:00Z',
              },
            ],
          },
        });
      if (procedure === 'events')
        return new Response(
          'event: message\ndata: {"json":{"kind":"caught-up","seq":0}}\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        );
      if (procedure === 'prepareAttachmentUpload') {
        const {
          json: { name },
        } = (await request.json()) as { json: { name: string } };
        const uploadId = `12345678-1234-4234-8234-${String(uploadIds.size + 1).padStart(12, '0')}`;
        uploadIds.set(name, uploadId);
        return Response.json({
          json: {
            uploadId,
            uploadUrl: `http://local-agent/rpc/local-agent/uploads/${uploadId}`,
            maxBodyBytes: 10485760,
            creationWithUpload: false,
          },
        });
      }
      if (procedure === 'completeAttachmentUpload') {
        const {
          json: { name },
        } = (await request.json()) as { json: { name: string } };
        return Response.json({
          json: {
            attachmentId: `stored-${name}`,
            kind: 'file',
            name: 'stored',
            mediaType: 'text/plain',
            byteLength: 4,
            url: null,
            width: null,
            height: null,
          },
        });
      }
      if (procedure === 'attachUrl')
        return Response.json({
          json: {
            attachmentId: 'stored-url',
            kind: 'url',
            name: 'example.com',
            mediaType: null,
            byteLength: 0,
            url: 'https://example.com/reference',
            width: null,
            height: null,
          },
        });
      if (procedure === 'sendMessage') {
        sentIds = (await request.json()).json.attachmentIds;
        return Response.json({ json: { turnId: 'turn-1' } });
      }
      if (procedure === 'readAttachment')
        return Response.json({
          json: {
            name: 'picked.png',
            mediaType: 'image/png',
            base64: btoa(
              String.fromCharCode(
                ...uploaded.get(uploadIds.get('picked.png')!)!,
              ),
            ),
          },
        });
      return Response.json({ json: { turnIds: [] } });
    });
    const services = createProductServices(
      edition === 'free'
        ? {
            context: {
              kind: 'local-library',
              accountId: 'test-user',
              libraryId: 'library',
            },
          }
        : {
            context: {
              kind: 'online',
              access: {
                schemaVersion: 1,
                userId: 'test-user',
                edition: 'pro',
                revision: '1',
              },
            },
            session: signedInProductAuth().session,
          },
    );
    releases.push(() => services.dispose?.());
    const agent = services.agent!;
    expect(agent.attachmentsAvailable?.(documentId)).toBe(true);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    releases.push(() => client.clear());
    const wrapper = ({ children }: { children: ReactNode }) => (
      <RouterProvider>
        <QueryClientProvider client={client}>
          <AgentSessionProvider service={agent}>
            <WorkspaceDocumentBindingProvider
              value={{
                ref: {
                  workspaceId: documentId,
                  origin: {
                    kind: 'local',
                    accountId: 'test-user',
                    libraryId: 'library',
                  },
                },
              }}
            >
              {children}
            </WorkspaceDocumentBindingProvider>
          </AgentSessionProvider>
        </QueryClientProvider>
      </RouterProvider>
    );
    render(<Panel documentId={documentId} />, { wrapper });
    const user = userEvent.setup();
    // Files are picked from the composer's Add menu (3a13838e0).
    await user.click(await screen.findByRole('button', { name: 'Add' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Add files' }),
    );
    await waitFor(() =>
      expect(
        screen.getAllByRole('button', { name: 'Preview picked.png' }).length,
      ).toBeGreaterThan(0),
    );
    const editor = screen.getByRole('textbox');
    // Picking leaves the caret after the PNG, so the pasted file lands after
    // it. A click here would move the caret wherever the DOM puts it.
    editor.addEventListener(
      'paste',
      (event) => {
        Object.defineProperty(
          (event as ClipboardEvent).clipboardData,
          'files',
          {
            value: [
              new File(['pasted text'], 'pasted.txt', { type: 'text/plain' }),
            ],
          },
        );
      },
      { capture: true, once: true },
    );
    await user.paste('');
    await user.type(editor, 'Inspect these');
    await user.click(screen.getByRole('button', { name: 'Attach URL' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(calls.some((path) => path.endsWith('/sendMessage'))).toBe(true),
    );
    expect([...sentIds].sort()).toEqual([
      'stored-pasted.txt',
      'stored-picked.png',
      'stored-url',
    ]);
    expect(uploaded.size).toBe(2);
    expect([...uploaded.get(uploadIds.get('picked.png')!)!]).toEqual([...png]);
    expect([...uploaded.get(uploadIds.get('pasted.txt')!)!]).toEqual([
      ...new TextEncoder().encode('pasted text'),
    ]);
    agent.openReader?.(documentId, 'local-session');
    expect(
      await agent.readAttachment({
        sessionId: 'local-session',
        attachmentId: 'stored-picked.png',
      }),
    ).toMatchObject({
      mediaType: 'image/png',
      base64: btoa(String.fromCharCode(...png)),
    });
    expect(network).not.toHaveBeenCalled();
  },
);
