import {
  agentFailureMessage,
  GENERIC_DELIVERY_FAILURE,
} from '@/features/ai-agent/domain/aiNotices';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import {
  createWorkspaceEditAuthority,
  bindWorkspaceEditAuthority,
  WorkspaceEditDeniedError,
} from '@/features/editor/core/workspace/workspaceEditAuthority';
import { ORPCError } from '@orpc/client';
import {
  AgentSendMessageInputSchema,
  AgentSessionEventPayloadSchema,
  LocalFileRequestSchema,
  type AgentEditorContext,
  type AgentSessionEvent,
  type AgentSessionModelOption,
  type AgentSessionSummary,
} from '@repo/api-contracts';
import { describe, expect, it, vi } from 'vitest';
import type { AiDeviceConnection } from '@/features/ai-agent/aiExecutionService';
import { createAgentSessionService } from '@/features/agent/application/agentSessionService';
import { startAgentChat } from '@/features/agent/application/startAgentChat';
import { resolveAgentAttachmentPreview } from '@/features/agent/application/resolveAgentAttachmentPreview';
import { attachmentFromPickedFile } from '@/features/agent/domain/agentAttachments';
import { createLocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { ApiClient } from '@/shared/api/client';
import { fakeAgentEventsMany } from '../_agentEventsMany';
import { fakeLocalAgentHost } from '../local/_fakeLocalAgentHost';

const crystal: AgentSessionModelOption = {
  id: 'crystal:e2e:scripted',
  displayName: 'E2E scripted model',
  executionLocation: 'crystal',
  availability: 'available',
  vision: false,
};
const device: AgentSessionModelOption = {
  id: 'device:codex:x',
  displayName: 'Codex',
  executionLocation: 'device',
  availability: 'available',
  vision: false,
};
const summary: AgentSessionSummary = {
  sessionId: 's1',
  documentId: 'd1',
  model: { id: crystal.id, executionLocation: 'crystal' },
  title: null,
  lastTurn: null,
  createdAt: '2026-10-01T10:00:00.000Z',
};
const connected: AiDeviceConnection = {
  kind: 'connected',
  deviceId: 'mac',
  connectionId: 'c1',
};
const editorContext = { pageId: 'p1', selectedIds: ['n1'] };

function mockAgentApi() {
  const events = vi.fn();
  return {
    listModels: vi.fn(
      async (input: {
        device?: { deviceId: string; connectionId: string };
      }) => ({ models: input.device ? [device, crystal] : [crystal] }),
    ),
    listSessions: vi.fn(async () => ({ sessions: [summary] })),
    rebindSession: vi.fn(async () => ({ connected: true })),
    createSession: vi.fn(async () => summary),
    sendMessage: vi.fn(async () => ({ turnId: 't1' })),
    cancelTurn: vi.fn(async () => ({ result: 'requested' as const })),
    readLookImage: vi.fn(async () => ({
      mediaType: 'image/png' as const,
      base64: 'x',
    })),
    attachUrl: vi.fn(async () => ({
      attachmentId: 'att-1',
      kind: 'url' as const,
      name: 'stripe.com/pricing',
      mediaType: null,
      byteLength: 0,
      url: 'https://stripe.com/pricing',
      width: null,
      height: null,
    })),
    events,
    eventsMany: fakeAgentEventsMany(events),
  };
}

function setup(
  connection: AiDeviceConnection = connected,
  discoverDeviceModels?: () => Promise<readonly []>,
  localFile?: import('@/platform').LocalAiHost['localFile'],
  connectionEvents?: Pick<
    import('@/features/agent/application/agentSessionService').AgentSessionServiceDependencies,
    'connectDevice' | 'subscribeDeviceConnected'
  >,
) {
  const agent = mockAgentApi();
  const service = createAgentSessionService({
    api: { agent } as unknown as Pick<ApiClient, 'agent'>,
    connectDevice: async () => connection,
    ...connectionEvents,
    localFiles: () => localFile,
    ...(discoverDeviceModels ? { discoverDeviceModels } : {}),
    uploadBaseUrl: 'https://api.crystal.design',
    getAuthorization: async () => ({
      credential: 'c',
      credentials: 'include',
      headers: {},
    }),
  });
  return { agent, service };
}

describe('agent session service', () => {
  it('keeps drafts through initial request acquisition and retires them with the authenticated owner', async () => {
    const h = setup();
    let owner = new AbortController();
    const service = createAgentSessionService({
      api: { agent: h.agent } as unknown as Pick<ApiClient, 'agent'>,
      captureRequest: () => ({
        api: { agent: h.agent } as unknown as Pick<ApiClient, 'agent'>,
        signal: owner.signal,
        getAuthorization: async () => ({
          credential: 'c',
          credentials: 'include',
          headers: {},
        }),
      }),
      connectDevice: async () => connected,
      uploadBaseUrl: 'https://api.crystal.design',
      getAuthorization: async () => ({
        credential: 'c',
        credentials: 'include',
        headers: {},
      }),
    });
    const draft = service.drafts.get('doc', null, 'Unsent message');
    await service.listModels();
    expect(service.drafts.get('doc', null)).toBe(draft);
    expect(draft.store.getState().text).toBe('Unsent message');
    owner.abort();
    expect(draft.store.getState().text).toBe('');
    owner = new AbortController();
    await service.listModels();
    expect(service.drafts.get('doc', null).store.getState().text).toBe('');
    service.dispose();
    h.service.dispose();
  });

  it('previews a picked native file before any message registers it', async () => {
    const file = {
      deviceId: 'mac',
      path: '/Users/test/Photo ć.png',
      name: 'Photo ć.png',
      mediaType: 'image/png',
      modifiedAt: 1000,
      byteLength: 100,
      previewUrl: 'crystal-file://original',
    };
    let registered = false;
    const localFile = vi.fn<
      NonNullable<import('@/platform').LocalAiHost['localFile']>
    >(async (request) => {
      if (request.action === 'register') registered = true;
      return registered ? file : null;
    });
    const { agent, service } = setup(connected, undefined, localFile);
    const toFile = vi.fn(async (): Promise<File> => {
      throw new Error('native previews must not copy the file into memory');
    });
    const source = await resolveAgentAttachmentPreview(
      service,
      { documentId: 'd1', sessionId: null },
      attachmentFromPickedFile({
        name: file.name,
        localReference: {
          name: file.name,
          path: file.path,
          previewUrl: 'asset://picked',
        },
        toFile,
      }),
    );
    expect(source).toMatchObject({ kind: 'image', src: file.previewUrl });
    expect(localFile).toHaveBeenCalledWith({
      action: 'register',
      path: file.path,
    });
    expect(toFile).not.toHaveBeenCalled();
    expect(agent.createSession).not.toHaveBeenCalled();
    expect(agent.sendMessage).not.toHaveBeenCalled();
    service.dispose();
  });

  it.each(['account', 'library', 'edit access', 'service'] as const)(
    'registers a picked native file in its current library and refuses %s retirement',
    async (retired) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `picked-local-${crypto.randomUUID()}`,
      });
      bindWorkspaceDocumentRef(doc, {
        workspaceId: doc.id,
        origin: {
          kind: 'local',
          accountId: 'picker-owner',
          libraryId: 'picked-library',
        },
      });
      const authority = createWorkspaceEditAuthority({
        capabilities: { canView: true, canEdit: true },
        authorizationVersion: 'picked-library',
      });
      bindWorkspaceEditAuthority(doc, authority);
      setCurrentDoc(doc);
      const documents = createLocalAgentDocuments();
      const release = documents.register(doc, fakeLocalAgentHost(doc.id).host);
      const owner = new AbortController();
      const h = setup();
      h.service.dispose();
      const api = { agent: h.agent } as unknown as Pick<ApiClient, 'agent'>;
      const file = {
        deviceId: 'this-mac',
        path: '/Users/test/Photo%20ć.png',
        name: 'Photo%20ć.png',
        mediaType: 'image/png',
        modifiedAt: 1000,
        byteLength: 100,
        previewUrl: 'crystal-file://picked',
      };
      const localFile = vi.fn<
        NonNullable<import('@/platform').LocalAiHost['localFile']>
      >(async (request) => {
        LocalFileRequestSchema.parse(request);
        return file;
      });
      const hostedFile = vi.fn();
      const connectDevice = vi.fn();
      const captureRequest = vi.fn(
        (documentId?: string, libraryId?: string) => {
          const captured = documents.capture(
            documentId!,
            'picker-owner',
            libraryId,
          );
          return {
            api,
            onDevice: true as const,
            signal: AbortSignal.any([owner.signal, captured.signal]),
            getAuthorization: vi.fn(),
          };
        },
      );
      const service = createAgentSessionService({
        api,
        captureRequest,
        localDevice: () => ({ localFile, deviceId: async () => file.deviceId }),
        localFiles: () => hostedFile,
        connectDevice,
        uploadBaseUrl: '',
        getAuthorization: vi.fn(),
      });
      const register = () =>
        service.registerPickedFile({ documentId: doc.id, path: file.path });
      try {
        await expect(register()).resolves.toEqual(file);
        expect(captureRequest).toHaveBeenCalledWith(doc.id, 'picked-library');
        expect(localFile).toHaveBeenCalledWith({
          action: 'register',
          path: file.path,
        });
        localFile.mockImplementationOnce(async (request) => {
          LocalFileRequestSchema.parse(request);
          if (retired === 'account') owner.abort();
          else if (retired === 'library') await release();
          else if (retired === 'service') service.dispose();
          else
            authority.update({
              capabilities: { canView: true, canEdit: false },
              authorizationVersion: 'view',
            });
          return file;
        });
        await expect(register()).rejects.toThrow();
        localFile.mockClear();
        await expect(register()).rejects.toThrow();
        expect(localFile).not.toHaveBeenCalled();
        expect(hostedFile).not.toHaveBeenCalled();
        expect(connectDevice).not.toHaveBeenCalled();
      } finally {
        service.dispose();
        setCurrentDoc(null);
        await release();
        await doc.destroy();
      }
    },
  );

  it('sends a native movie by original reference without reading or uploading it', async () => {
    const file = {
      deviceId: 'mac',
      path: '/Users/test/Film ć.mp4',
      name: 'Film ć.mp4',
      mediaType: 'video/mp4',
      modifiedAt: 1000,
      byteLength: 500_000_000,
    };
    const localFile = vi.fn(async () => ({
      ...file,
      previewUrl: 'asset://movie',
    }));
    const { agent, service } = setup(connected, undefined, localFile);
    agent.createSession.mockResolvedValueOnce({
      ...summary,
      model: { id: device.id, executionLocation: 'device' },
    });
    await service.createSession({ documentId: 'd1', model: device });
    const toFile = vi.fn(async (): Promise<File> => {
      throw new Error('must not read file');
    });
    await service.sendMessage({
      documentId: 'd1',
      sessionId: 's1',
      text: 'Analyze',
      editorContext,
      attachments: [
        {
          id: 'local',
          name: file.name,
          path: file.path,
          kind: 'file',
          file: { name: file.name, toFile },
        },
      ],
    });
    expect(localFile).toHaveBeenCalledWith({
      action: 'register',
      path: file.path,
      kind: 'file',
    });
    expect(toFile).not.toHaveBeenCalled();
    expect(agent.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        attachmentIds: [],
        localFiles: [file],
        fileMentions: [
          {
            id: 'F1',
            name: file.name,
            kind: 'file',
            source: { kind: 'local-file', path: file.path },
          },
        ],
      }),
    );
    service.dispose();
  });

  it('keeps a device attachment out of the upload path when its local bridge is unavailable', async () => {
    const { agent, service } = setup(connected);
    agent.createSession.mockResolvedValueOnce({
      ...summary,
      model: { id: device.id, executionLocation: 'device' },
    });
    await service.createSession({ documentId: 'd1', model: device });
    const toFile = vi.fn(
      async () =>
        new File(['local bytes'], 'brief.txt', { type: 'text/plain' }),
    );
    try {
      await expect(
        service.sendMessage({
          documentId: 'd1',
          sessionId: 's1',
          text: 'Read the brief',
          editorContext,
          attachments: [
            {
              id: 'file',
              name: 'brief.txt',
              kind: 'file',
              path: '/tmp/brief.txt',
              file: { name: 'brief.txt', toFile },
            },
          ],
        }),
      ).rejects.toThrow('ATTACHMENT_UPLOAD_UNREADABLE');
      expect(toFile).not.toHaveBeenCalled();
      expect(agent.sendMessage).not.toHaveBeenCalled();
    } finally {
      service.dispose();
    }
  });

  it('attaches hosted links before sending and preserves aliases for mixed device attachments', async () => {
    const file = {
      deviceId: 'mac',
      path: '/Users/test/brief.txt',
      name: 'brief.txt',
      mediaType: 'text/plain',
      modifiedAt: 1,
      byteLength: 5,
    };
    const { agent, service } = setup(
      connected,
      undefined,
      vi.fn(async () => ({ ...file, previewUrl: 'asset://brief' })),
    );
    agent.createSession.mockResolvedValueOnce({
      ...summary,
      sessionId: 'mixed-session',
      model: { id: device.id, executionLocation: 'device' },
    });
    try {
      agent.sendMessage.mockResolvedValueOnce({ turnId: 'link-turn' });
      const hostedMentions = [
        {
          id: 'F1',
          name: 'stripe.com/pricing',
          kind: 'link',
          source: { kind: 'attachment', attachmentId: 'att-1' },
        },
      ];
      await service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'Like this',
        editorContext,
        attachments: [
          {
            id: 'x',
            name: 'stripe.com/pricing',
            kind: 'link',
            url: 'https://stripe.com/pricing',
          },
        ],
      });
      expect(agent.attachUrl).toHaveBeenCalledExactlyOnceWith({
        sessionId: 's1',
        url: 'https://stripe.com/pricing',
      });
      expect(agent.sendMessage).toHaveBeenCalledExactlyOnceWith({
        sessionId: 's1',
        text: 'Like this',
        attachmentIds: ['att-1'],
        editorContext,
        fileMentions: hostedMentions,
      });
      expect(agent.attachUrl.mock.invocationCallOrder[0]).toBeLessThan(
        agent.sendMessage.mock.invocationCallOrder[0]!,
      );
      expect(service.timelines.getSnapshot('s1').pending).toEqual([
        {
          turnId: 'link-turn',
          text: 'Like this',
          attachmentIds: ['att-1'],
          fileMentions: hostedMentions,
        },
      ]);

      const defaultAttachment = agent.attachUrl.getMockImplementation()!;
      agent.attachUrl.mockImplementationOnce(async () => ({
        ...(await defaultAttachment()),
        attachmentId: 'mixed-attachment',
        name: 'example.com',
        url: 'https://example.com',
      }));

      await service.createSession({ documentId: 'd1', model: device });
      await service.sendMessage({
        documentId: 'd1',
        sessionId: 'mixed-session',
        text: 'Compare [F2] with [F1]',
        editorContext,
        attachments: [
          {
            id: 'link',
            name: 'example.com',
            kind: 'link',
            url: 'https://example.com',
          },
          { id: 'local', name: file.name, kind: 'file', path: file.path },
        ],
      });
      const fileMentions = [
        {
          id: 'F1',
          name: 'example.com',
          kind: 'link',
          source: { kind: 'attachment', attachmentId: 'mixed-attachment' },
        },
        {
          id: 'F2',
          name: file.name,
          kind: 'file',
          source: { kind: 'local-file', path: file.path },
        },
      ];
      expect(agent.sendMessage).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          sessionId: 'mixed-session',
          text: 'Compare [F2] with [F1]',
          localFiles: [file],
          attachmentIds: ['mixed-attachment'],
          fileMentions,
        }),
      );
      expect(agent.attachUrl).toHaveBeenNthCalledWith(2, {
        sessionId: 'mixed-session',
        url: 'https://example.com',
      });
      expect(
        service.timelines.getSnapshot('mixed-session').pending[0],
      ).toMatchObject({
        attachmentIds: ['mixed-attachment'],
        fileMentions,
        localFiles: [file],
      });
    } finally {
      service.dispose();
    }
  });

  it('retains the live stream when steering and terminal events overtake the RPC response', async () => {
    const { agent, service } = setup();
    let publish!: (events: AgentSessionEvent[]) => void;
    const later = new Promise<AgentSessionEvent[]>((resolve) => {
      publish = resolve;
    });
    const event = (
      seq: number,
      payload: AgentSessionEvent['payload'],
    ): AgentSessionEvent => ({
      seq,
      turnId: 't1',
      sessionPath: [],
      createdAt: '2026-10-01T10:00:00Z',
      payload,
    });
    agent.events.mockImplementation(
      async (_input: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          yield event(1, {
            kind: 'turn.queued',
            ordinal: 1,
            text: 'Original',
            attachmentIds: ['original'],
          });
          yield event(2, { kind: 'turn.started', ordinal: 1 });
          yield event(3, {
            kind: 'message.delta',
            step: 0,
            attempt: 1,
            delta: 'Before',
          });
          yield* await later;
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })(),
    );
    const stop = service.timelines.subscribe('s1', () => {});
    try {
      await vi.waitFor(() =>
        expect(service.timelines.getSnapshot('s1').timeline.lastSeq).toBe(3),
      );
      const revision = service.timelines.getRevision('s1');
      agent.sendMessage.mockImplementationOnce(async () => {
        publish([
          event(4, {
            kind: 'message.received',
            messageId: 'm1',
            text: 'Blue',
            attachmentIds: ['blue'],
          }),
          event(5, { kind: 'message.completed', step: 0, text: 'BeforeAfter' }),
          event(6, { kind: 'turn.completed' }),
        ]);
        await vi.waitFor(() =>
          expect(service.timelines.getSnapshot('s1').timeline.lastSeq).toBe(6),
        );
        return { turnId: 't1' };
      });
      await service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'Blue',
        attachmentIds: ['blue'],
        editorContext,
      });
      const snapshot = service.timelines.getSnapshot('s1');
      expect(snapshot.pending).toEqual([]);
      expect(snapshot.timeline.turns).toHaveLength(1);
      expect(snapshot.timeline.turns[0]).toMatchObject({
        userText: 'Original',
        attachmentIds: ['original'],
        phase: 'completed',
        items: [
          { kind: 'text', text: 'Before' },
          { kind: 'user-message', messageId: 'm1', attachmentIds: ['blue'] },
          { kind: 'text', text: 'After' },
        ],
      });
      expect(agent.events).toHaveBeenCalledOnce();
      expect(service.timelines.getRevision('s1')).toBe(revision);
    } finally {
      stop();
      service.dispose();
    }
  });

  it('queues a message on a server that holds queued messages, without waiting for the live turn', async () => {
    const { agent, service } = setup();
    agent.listSessions.mockImplementation(async () => ({
      sessions: [{ ...summary, model: { ...summary.model, canQueue: true } }],
    }));
    agent.events.mockImplementation(
      async (_input: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          yield {
            seq: 1,
            turnId: 't1',
            sessionPath: [],
            createdAt: '2026-10-01T10:00:00Z',
            payload: {
              kind: 'turn.queued',
              ordinal: 1,
              text: 'Original',
              attachmentIds: [],
            },
          } satisfies AgentSessionEvent;
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })(),
    );
    const stop = service.timelines.subscribe('s1', () => {});
    try {
      await vi.waitFor(() =>
        expect(service.timelines.getSnapshot('s1').timeline.lastSeq).toBe(1),
      );
      agent.sendMessage.mockImplementationOnce(async () => ({ turnId: 't2' }));
      const other = { ...crystal, id: 'crystal:other' };
      await service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'Over to you',
        model: other,
        delivery: 'queue',
        editorContext,
      });
      expect(agent.sendMessage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          text: 'Over to you',
          delivery: 'queue',
          model: { kind: 'crystal', modelId: other.id },
        }),
      );
      expect(service.timelines.getSnapshot('s1').pending).toEqual([
        expect.objectContaining({ turnId: 't2' }),
      ]);
    } finally {
      stop();
      service.dispose();
    }
  });

  it('holds a queued message itself on a server that cannot, until the live turn ends', async () => {
    const { agent, service } = setup();
    let publish!: (events: AgentSessionEvent[]) => void;
    const later = new Promise<AgentSessionEvent[]>((resolve) => {
      publish = resolve;
    });
    const event = (
      seq: number,
      payload: AgentSessionEvent['payload'],
    ): AgentSessionEvent => ({
      seq,
      turnId: 't1',
      sessionPath: [],
      createdAt: '2026-10-01T10:00:00Z',
      payload,
    });
    agent.events.mockImplementation(
      async (_input: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          yield event(1, {
            kind: 'turn.queued',
            ordinal: 1,
            text: 'Original',
            attachmentIds: [],
          });
          yield event(2, { kind: 'turn.started', ordinal: 1 });
          yield* await later;
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
        })(),
    );
    const stop = service.timelines.subscribe('s1', () => {});
    try {
      await vi.waitFor(() =>
        expect(service.timelines.getSnapshot('s1').timeline.lastSeq).toBe(2),
      );
      agent.sendMessage.mockImplementationOnce(async () => ({ turnId: 't2' }));
      const other = { ...crystal, id: 'crystal:other' };
      let sent = false;
      const sending = service
        .sendMessage({
          documentId: 'd1',
          sessionId: 's1',
          text: 'Over to you',
          model: other,
          delivery: 'queue',
          editorContext,
        })
        .then(() => (sent = true));
      await vi.waitFor(() =>
        expect(service.getOutgoing?.('s1')).toMatchObject({
          text: 'Over to you',
          startsTurn: true,
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(agent.sendMessage).not.toHaveBeenCalled();
      expect(sent).toBe(false);

      publish([event(3, { kind: 'turn.completed' })]);
      await sending;
      expect(agent.sendMessage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          sessionId: 's1',
          text: 'Over to you',
          model: { kind: 'crystal', modelId: other.id },
        }),
      );
      // An older server refuses the field: the held message starts a turn plainly.
      expect(agent.sendMessage).not.toHaveBeenCalledWith(
        expect.objectContaining({ delivery: 'queue' }),
      );
    } finally {
      stop();
      service.dispose();
    }
  });

  it('keeps a same-turn steering response from replacing pending text or active canvas targets', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'd1' });
    setCurrentDoc(doc);
    const { agent, service } = setup();
    agent.events.mockImplementation(
      async (_input: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
          yield* [];
        })(),
    );
    const canvas = service.canvas.acquire(doc);
    try {
      await service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'Original',
        editorContext,
        attachmentIds: ['original-file'],
      });
      const before = canvas.store.getSnapshot();
      expect(service.timelines.getSnapshot('s1').pending).toEqual([
        { turnId: 't1', text: 'Original', attachmentIds: ['original-file'] },
      ]);
      const steeringContext: AgentEditorContext = {
        pageId: null,
        selectedIds: ['steered-node'],
      };
      await service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'Steering',
        editorContext: steeringContext,
        attachmentIds: ['steering-file'],
      });
      expect(canvas.store.getSnapshot()).toBe(before);
      expect(service.timelines.getSnapshot('s1').pending).toEqual([
        { turnId: 't1', text: 'Original', attachmentIds: ['original-file'] },
      ]);
      expect(agent.sendMessage).toHaveBeenLastCalledWith({
        sessionId: 's1',
        text: 'Steering',
        attachmentIds: ['steering-file'],
        editorContext: steeringContext,
      });
    } finally {
      canvas.release();
      service.dispose();
      setCurrentDoc(null);
      await doc.destroy();
    }
  });

  it('honours Send now pressed before the server answered a steering message', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'd1' });
    setCurrentDoc(doc);
    const { agent, service } = setup();
    const sendNow = vi.fn(async () => ({ result: 'requested' as const }));
    Object.assign(agent, { sendNow });
    agent.events.mockImplementation(
      async (_input: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
          yield* [];
        })(),
    );
    try {
      await service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'Original',
        editorContext,
      });
      let answer!: (value: { turnId: string }) => void;
      agent.sendMessage.mockImplementationOnce(
        () => new Promise((resolve) => (answer = resolve)),
      );
      const steering = service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'Make it blue',
        editorContext,
      });
      await vi.waitFor(() =>
        expect(agent.sendMessage).toHaveBeenCalledTimes(2),
      );
      // The second Enter arrives while the message is on its way.
      await service.sendNow!({ sessionId: 's1' });
      expect(service.getOutgoing?.('s1')?.sendNow).toBe(true);
      expect(sendNow).not.toHaveBeenCalled();
      answer({ turnId: 't1' });
      await steering;
      expect(sendNow).toHaveBeenCalledExactlyOnceWith({ turnId: 't1' });
      // Answered: the queue head is named directly.
      await service.sendNow!({
        sessionId: 's1',
        turnId: 't1',
        messageId: 'm1',
      });
      expect(sendNow).toHaveBeenLastCalledWith({
        turnId: 't1',
        messageId: 'm1',
      });
    } finally {
      service.dispose();
      setCurrentDoc(null);
      await doc.destroy();
    }
  });

  it('preserves the unavailable-device explanation and falls back when a connected catalogue disappears', async () => {
    const diagnostic = {
      code: 'agent.device-required' as const,
      message: 'Local AI requires the macOS app.',
    };
    const connectDevice = vi
      .fn<() => Promise<AiDeviceConnection>>()
      .mockResolvedValueOnce({ kind: 'unavailable', diagnostic })
      .mockResolvedValue(connected);
    const { agent, service } = setup(connected, undefined, undefined, {
      connectDevice,
      subscribeDeviceConnected: () => () => {},
    });
    try {
      await expect(service.listModels()).resolves.toEqual({
        models: [crystal],
        diagnostics: [diagnostic],
      });
      expect(agent.listModels).toHaveBeenCalledExactlyOnceWith(
        {},
        { signal: expect.any(AbortSignal) },
      );

      await service.queries.invalidateModels();
      agent.listModels.mockImplementationOnce(async () => {
        throw new ORPCError('AGENT_MODEL_UNAVAILABLE', { status: 409 });
      });
      const catalog = await service.listModels();
      expect(catalog.models).toEqual([crystal]);
      expect(catalog.diagnostics.map(({ code }) => code)).toEqual([
        'agent.device-disconnected',
      ]);
      expect(agent.listModels.mock.calls.map(([input]) => input)).toEqual([
        {},
        { device: { deviceId: 'mac', connectionId: 'c1' } },
        {},
      ]);
    } finally {
      service.dispose();
    }
  });

  it('pins a device session to the live connection and a Crystal session to its id', async () => {
    const { agent, service } = setup();
    await service.createSession({ documentId: 'd1', model: device });
    await service.createSession({ documentId: 'd1', model: crystal });
    expect(agent.createSession.mock.calls).toEqual([
      [
        {
          documentId: 'd1',
          model: {
            kind: 'device',
            offeringId: 'device:codex:x',
            device: { deviceId: 'mac', connectionId: 'c1' },
          },
        },
      ],
      [
        {
          documentId: 'd1',
          model: { kind: 'crystal', modelId: 'crystal:e2e:scripted' },
        },
      ],
    ]);
    const offline = setup({
      kind: 'unavailable',
      diagnostic: { code: 'agent.device-disconnected', message: 'x' },
    });
    await expect(
      offline.service.createSession({ documentId: 'd1', model: device }),
    ).rejects.toThrow('LOCAL_AI_DEVICE_DISCONNECTED');
  });

  it('rebinds an existing device conversation before its next message', async () => {
    const { agent, service } = setup();
    agent.listSessions.mockResolvedValueOnce({
      sessions: [
        {
          ...summary,
          model: { id: device.id, executionLocation: 'device' as const },
        },
      ],
    });
    await service.sendMessage({
      documentId: 'd1',
      sessionId: 's1',
      text: 'Continue',
      editorContext,
    });
    expect(agent.rebindSession).toHaveBeenCalledWith({
      sessionId: 's1',
      device: { deviceId: 'mac', connectionId: 'c1' },
    });
    expect(agent.rebindSession.mock.invocationCallOrder[0]).toBeLessThan(
      agent.sendMessage.mock.invocationCallOrder[0]!,
    );
    service.dispose();
  });

  it('rebinds a running device conversation after reconnection without sending another turn', async () => {
    let connectedListener!: (
      device: Extract<AiDeviceConnection, { kind: 'connected' }>,
    ) => void;
    const agent = {
      listSessions: vi.fn(async () => ({
        sessions: [
          {
            ...summary,
            model: { id: device.id, executionLocation: 'device' as const },
          },
        ],
      })),
      rebindSession: vi.fn(async () => ({ connected: true })),
      sendMessage: vi.fn(),
      events: vi.fn(),
      eventsMany: vi.fn(),
    };
    const service = createAgentSessionService({
      api: { agent } as unknown as Pick<ApiClient, 'agent'>,
      connectDevice: async () => connected,
      subscribeDeviceConnected: (listener) => {
        connectedListener = listener;
        return () => undefined;
      },
      uploadBaseUrl: 'https://api.crystal.design',
      getAuthorization: async () => ({
        credential: 'c',
        credentials: 'include',
        headers: {},
      }),
    });
    await service.listSessions('d1');
    connectedListener({
      kind: 'connected',
      deviceId: 'mac',
      connectionId: 'c2',
    });
    await vi.waitFor(() =>
      expect(agent.rebindSession).toHaveBeenCalledWith({
        sessionId: 's1',
        device: { deviceId: 'mac', connectionId: 'c2' },
      }),
    );
    expect(agent.sendMessage).not.toHaveBeenCalled();
    service.dispose();
  });

  it('retries a temporary rebind failure on the new connection', async () => {
    let connectedListener!: (
      device: Extract<AiDeviceConnection, { kind: 'connected' }>,
    ) => void;
    const agent = {
      listSessions: vi.fn(async () => ({
        sessions: [
          {
            ...summary,
            model: { id: device.id, executionLocation: 'device' as const },
          },
        ],
      })),
      rebindSession: vi
        .fn()
        .mockRejectedValueOnce(new Error('network unavailable'))
        .mockResolvedValue({ connected: true }),
      events: vi.fn(),
      eventsMany: vi.fn(),
    };
    const service = createAgentSessionService({
      api: { agent } as unknown as Pick<ApiClient, 'agent'>,
      connectDevice: async () => connected,
      subscribeDeviceConnected: (listener) => {
        connectedListener = listener;
        return () => undefined;
      },
      rebindRetryDelayMs: 1,
      uploadBaseUrl: 'https://api.crystal.design',
      getAuthorization: async () => ({
        credential: 'c',
        credentials: 'include',
        headers: {},
      }),
    });
    await service.listSessions('d1');
    connectedListener({
      kind: 'connected',
      deviceId: 'mac',
      connectionId: 'c2',
    });
    await vi.waitFor(() =>
      expect(agent.rebindSession).toHaveBeenCalledTimes(2),
    );
    service.dispose();
  });

  it('starts a chat as one operation and shows its message while it is queued', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'd1' });
    setCurrentDoc(doc);
    const { agent, service } = setup();
    try {
      await expect(
        startAgentChat(service, {
          documentId: 'd1',
          model: crystal,
          text: 'Make a hero',
          editorContext,
        }),
      ).resolves.toEqual({ sessionId: 's1', turnId: 't1' });
      expect(agent.sendMessage).toHaveBeenCalledWith({
        sessionId: 's1',
        text: 'Make a hero',
        attachmentIds: [],
        editorContext,
      });
      expect(service.timelines.getSnapshot('s1').pending).toEqual([
        { turnId: 't1', text: 'Make a hero' },
      ]);
    } finally {
      service.dispose();
      setCurrentDoc(null);
      await doc.destroy();
    }
  });
});

it('viewer agent launch and direct send never start a server turn', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'd1' });
  const authority = createWorkspaceEditAuthority({
    capabilities: { canView: true, canEdit: false },
    authorizationVersion: 'live',
  });
  bindWorkspaceEditAuthority(doc, authority);
  setCurrentDoc(doc);
  const { service, agent } = setup();
  try {
    await expect(
      startAgentChat(service, {
        documentId: 'd1',
        model: crystal,
        text: 'Denied',
        editorContext,
      }),
    ).rejects.toThrow();
    await expect(
      service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'Denied',
        editorContext,
      }),
    ).rejects.toThrow();
    expect(agent.createSession).not.toHaveBeenCalled();
    expect(agent.sendMessage).not.toHaveBeenCalled();
  } finally {
    service.dispose();
    setCurrentDoc(null);
    await doc.destroy();
  }
});

it.each(['replacement', 'closed'] as const)(
  'does not continue an original launch after delayed creation and %s acquisition',
  async (next) => {
    const original = await WorkspaceTesting.open({ workspaceId: 'd1' });
    const authority = createWorkspaceEditAuthority({
      capabilities: { canView: true, canEdit: true },
      authorizationVersion: 'original-link',
    });
    const retire = bindWorkspaceEditAuthority(original, authority);
    setCurrentDoc(original);
    const { service, agent } = setup();
    let complete!: (value: AgentSessionSummary) => void;
    agent.createSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const pending = startAgentChat(service, {
      documentId: 'd1',
      model: crystal,
      text: 'Queued original',
      editorContext,
      attachments: [
        {
          id: 'link',
          name: 'attachment',
          kind: 'link',
          url: 'https://original.example/',
        },
      ],
    });
    const outcome = pending.then(
      () => 'accepted',
      () => 'denied',
    );
    retire();
    const replacement =
      next === 'replacement'
        ? await WorkspaceTesting.open({ workspaceId: 'd1' })
        : null;
    if (replacement)
      bindWorkspaceEditAuthority(
        replacement,
        createWorkspaceEditAuthority({
          capabilities: { canView: true, canEdit: true },
          authorizationVersion: 'replacement-link',
        }),
      );
    setCurrentDoc(replacement);
    try {
      complete(summary);
      expect(await outcome).toBe('denied');
      expect(agent.attachUrl).not.toHaveBeenCalled();
      expect(agent.sendMessage).not.toHaveBeenCalled();
      if (replacement) {
        await startAgentChat(service, {
          documentId: 'd1',
          model: crystal,
          text: 'Explicit fresh launch',
          editorContext,
        });
        expect(agent.sendMessage).toHaveBeenCalledOnce();
      }
    } finally {
      setCurrentDoc(null);
      service.dispose();
      await original.destroy();
      await replacement?.destroy();
    }
  },
);

it('refuses a new launch without an acquired foreground document before any server mutation', async () => {
  setCurrentDoc(null);
  const { service, agent } = setup();
  try {
    await expect(
      startAgentChat(service, {
        documentId: 'd1',
        model: crystal,
        text: 'No acquisition',
        editorContext,
      }),
    ).rejects.toThrow();
    expect(agent.createSession).not.toHaveBeenCalled();
    expect(agent.sendMessage).not.toHaveBeenCalled();
  } finally {
    service.dispose();
  }
});

it('R172 real bound View document rejects launch and direct create/send with a fixed edit-access notice and no RPC', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'd1' });
  const retire = bindWorkspaceEditAuthority(
    doc,
    createWorkspaceEditAuthority({
      capabilities: { canView: true, canEdit: false },
      authorizationVersion: 'actual-view',
    }),
  );
  setCurrentDoc(doc);
  const { service, agent } = setup();
  const original = doc.captureSnapshot().update;
  try {
    const errors: unknown[] = [];
    for (const attempt of [
      () =>
        startAgentChat(service, {
          documentId: 'd1',
          model: crystal,
          text: 'Add a card',
          editorContext,
        }),
      () => service.createSession({ documentId: 'd1', model: crystal }),
      () =>
        service.sendMessage({
          documentId: 'd1',
          sessionId: 's1',
          text: 'Add a card',
          editorContext,
        }),
    ]) {
      const error = await attempt().then(
        () => undefined,
        (failure) => failure,
      );
      expect(error).toBeInstanceOf(WorkspaceEditDeniedError);
      expect(error.code).toBe('WORKSPACE_EDIT_DENIED');
      expect(agent.createSession).not.toHaveBeenCalled();
      expect(agent.sendMessage).not.toHaveBeenCalled();
      expect(doc.captureSnapshot().update).toEqual(original);
      errors.push(error);
    }
    for (const error of errors)
      expect(agentFailureMessage(error, GENERIC_DELIVERY_FAILURE)).toBe(
        'You need edit access to ask the agent to work on this workspace.',
      );
  } finally {
    retire();
    service.dispose();
    setCurrentDoc(null);
    await doc.destroy();
  }
});

it('does not cancel its own first discovery or stale refresh when connecting publishes a device', async () => {
  let notify:
    | ((device: Extract<AiDeviceConnection, { kind: 'connected' }>) => void)
    | undefined;
  let current = connected;
  const discoverDeviceModels = vi.fn(async () => [] as const);
  const { service, agent } = setup(connected, discoverDeviceModels, undefined, {
    subscribeDeviceConnected(listener) {
      notify = listener;
      return () => {};
    },
    async connectDevice() {
      notify?.(current);
      return current;
    },
  });
  try {
    await expect(service.listModels()).resolves.toEqual({
      models: [device, crystal],
      diagnostics: [],
    });
    expect(discoverDeviceModels).toHaveBeenCalledOnce();
    expect(discoverDeviceModels.mock.invocationCallOrder[0]).toBeLessThan(
      agent.listModels.mock.invocationCallOrder[0]!,
    );
    expect(agent.listModels).toHaveBeenCalledExactlyOnceWith(
      { device: { deviceId: 'mac', connectionId: 'c1' } },
      { signal: expect.any(AbortSignal) },
    );
    current = { ...connected, connectionId: 'c2' };
    await service.queries.invalidateModels();
    await expect(service.listModels()).resolves.toMatchObject({
      models: [device, crystal],
    });
    expect(agent.listModels).toHaveBeenCalledTimes(2);
    expect(agent.listModels).toHaveBeenLastCalledWith(
      { device: { deviceId: 'mac', connectionId: 'c2' } },
      { signal: expect.any(AbortSignal) },
    );
  } finally {
    service.dispose();
  }
});

it('uploads picked local files through request transport and refuses oversized files before upload', async () => {
  const { agent, service: unused } = setup();
  unused.dispose();
  const prepareAttachmentUpload = vi.fn(async () => ({
    uploadId: 'up',
    uploadUrl: '/rpc/local-agent/uploads/12345678-1234-4234-8234-123456789abc',
    maxBodyBytes: 10485760,
    creationWithUpload: false,
  }));
  const completeAttachmentUpload = vi.fn(async () => ({
    attachmentId: 'stored',
  }));
  const api = {
    agent: { ...agent, prepareAttachmentUpload, completeAttachmentUpload },
  } as unknown as Pick<ApiClient, 'agent'>;
  const upload = vi.fn(async () => {});
  const hostedUpload = vi.fn();
  const connectDevice = vi.fn();
  const service = createAgentSessionService({
    api,
    captureRequest: () => ({
      api,
      onDevice: true,
      upload,
      uploadBaseUrl: 'http://local-agent',
      getAuthorization: vi.fn(),
    }),
    connectDevice,
    upload: hostedUpload,
    uploadBaseUrl: 'https://hosted.test',
    getAuthorization: vi.fn(),
  });
  try {
    await service.sendMessage({
      documentId: 'd1',
      sessionId: 's1',
      text: 'file',
      editorContext,
      attachments: [
        {
          id: 'picked',
          name: 'brief.txt',
          kind: 'file',
          path: '/picked/brief.txt',
          file: {
            name: 'brief.txt',
            toFile: async () =>
              new File(['hello'], 'brief.txt', { type: 'text/plain' }),
          },
        },
      ],
    });
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://local-agent/rpc/local-agent/uploads/12345678-1234-4234-8234-123456789abc',
      }),
    );
    expect(agent.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentIds: ['stored'] }),
    );
    expect(hostedUpload).not.toHaveBeenCalled();
    expect(connectDevice).not.toHaveBeenCalled();
    upload.mockClear();
    agent.sendMessage.mockClear();
    await expect(
      service.sendMessage({
        documentId: 'd1',
        sessionId: 's1',
        text: 'large',
        editorContext,
        attachments: [
          {
            id: 'large',
            name: 'large.txt',
            kind: 'file',
            file: {
              name: 'large.txt',
              toFile: async () =>
                new File([new Uint8Array(10485761)], 'large.txt', {
                  type: 'text/plain',
                }),
            },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'too-large' });
    expect(upload).not.toHaveBeenCalled();
    expect(agent.sendMessage).not.toHaveBeenCalled();
  } finally {
    service.dispose();
  }
});

it.each([false, true])(
  'sends manually supplied text at the Unicode limit without staging a file (local: %s)',
  async (onDevice) => {
    const { agent, service: unused } = setup();
    unused.dispose();
    const text = '💪'.repeat(1_048_576);
    const sendMessage = vi.fn(async (input: unknown) => {
      const request = AgentSendMessageInputSchema.parse(input);
      AgentSessionEventPayloadSchema.parse({
        kind: 'turn.queued',
        ordinal: 1,
        text: request.text,
        attachmentIds: request.attachmentIds,
      });
      return { turnId: 't1' };
    });
    const api = { agent: { ...agent, sendMessage } } as unknown as Pick<
      ApiClient,
      'agent'
    >;
    const upload = vi.fn();
    const service = createAgentSessionService({
      api,
      captureRequest: () => ({
        api,
        ...(onDevice ? { onDevice: true, upload } : {}),
        getAuthorization: vi.fn(),
      }),
      connectDevice: vi.fn(),
      upload,
      uploadBaseUrl: 'https://hosted.test',
      getAuthorization: vi.fn(),
    });
    const input = { documentId: 'd1', sessionId: 's1', editorContext };

    try {
      await service.sendMessage({ ...input, text });
      expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ text, attachmentIds: [] }),
      );
      expect(upload).not.toHaveBeenCalled();
      await expect(
        service.sendMessage({ ...input, text: text + 'x' }),
      ).rejects.toThrow('AGENT_DRAFT_TOO_LONG');
      expect(sendMessage).toHaveBeenCalledTimes(1);
    } finally {
      service.dispose();
    }
  },
);

it.each(['toFile', 'hash', 'put', 'complete'] as const)(
  'never sends through a local service retired during %s',
  async (stage) => {
    const h = setup();
    h.service.dispose();
    const controller = new AbortController();
    const getAuthorization = vi.fn();
    const upload = vi.fn(async () => {
      if (stage === 'put') controller.abort();
    });
    const prepareAttachmentUpload = vi.fn(async () => ({
      uploadId: 'up',
      uploadUrl:
        'http://local-agent/rpc/local-agent/uploads/12345678-1234-4234-8234-123456789abc',
      maxBodyBytes: 10485760,
      creationWithUpload: false,
    }));
    const completeAttachmentUpload = vi.fn(async () => {
      if (stage === 'complete') controller.abort();
      return { attachmentId: 'stored' };
    });
    const api = {
      agent: { ...h.agent, prepareAttachmentUpload, completeAttachmentUpload },
    } as unknown as Pick<ApiClient, 'agent'>;
    const service = createAgentSessionService({
      api,
      captureRequest: () => ({
        api,
        onDevice: true,
        upload,
        uploadBaseUrl: 'http://local-agent',
        signal: controller.signal,
        getAuthorization,
      }),
      connectDevice: vi.fn(),
      uploadBaseUrl: 'https://hosted.test',
      getAuthorization,
    });
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    const spy = vi
      .spyOn(crypto.subtle, 'digest')
      .mockImplementation(async (...args) => {
        const result = await digest(...args);
        if (stage === 'hash') controller.abort();
        return result;
      });
    try {
      await expect(
        service.sendMessage({
          documentId: 'd1',
          sessionId: 's1',
          text: 'old',
          editorContext,
          attachments: [
            {
              id: 'file',
              name: 'brief.txt',
              kind: 'file',
              file: {
                name: 'brief.txt',
                toFile: async () => {
                  if (stage === 'toFile') controller.abort();
                  return new File(['hello'], 'brief.txt', {
                    type: 'text/plain',
                  });
                },
              },
            },
          ],
        }),
      ).rejects.toThrow();
      expect(h.agent.sendMessage).not.toHaveBeenCalled();
      if (stage === 'toFile' || stage === 'hash')
        expect(prepareAttachmentUpload).not.toHaveBeenCalled();
      if (stage !== 'complete')
        expect(completeAttachmentUpload).not.toHaveBeenCalled();
      expect(getAuthorization).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      service.dispose();
    }
  },
);

it.each(['deviceId', 'localFile'] as const)(
  'resolves helper-produced files on their matching local device and refuses retirement during %s',
  async (stage) => {
    const h = setup();
    h.service.dispose();
    const controller = new AbortController();
    let retiring = false;
    const localFile = vi.fn(async () => ({
      deviceId: 'this-mac',
      path: '/project/image.png',
      name: 'image.png',
      mediaType: 'image/png',
      modifiedAt: 1,
      byteLength: 10,
      previewUrl: 'asset://image',
    }));
    const connectDevice = vi.fn();
    const api = { agent: h.agent } as unknown as Pick<ApiClient, 'agent'>;
    const service = createAgentSessionService({
      api,
      captureRequest: () => ({
        api,
        onDevice: true,
        signal: controller.signal,
        getAuthorization: vi.fn(),
      }),
      connectDevice,
      uploadBaseUrl: '',
      getAuthorization: vi.fn(),
      localDevice: () => ({
        localFile,
        deviceId: async () => {
          if (retiring && stage === 'deviceId') controller.abort();
          return 'this-mac';
        },
      }),
    });
    try {
      const reference = { path: '/project/image.png', deviceId: 'this-mac' };
      expect(
        await service.readLocalFile({ documentId: 'd1', reference }),
      ).toMatchObject({ previewUrl: 'asset://image' });
      await service.openLocalFile({ documentId: 'd1', reference });
      expect(localFile).toHaveBeenCalledWith({
        action: 'resolve',
        workspaceId: 'd1',
        path: reference.path,
      });
      expect(localFile).toHaveBeenCalledWith({
        action: 'open',
        workspaceId: 'd1',
        path: reference.path,
      });
      localFile.mockClear();
      expect(
        await service.readLocalFile({
          documentId: 'd1',
          reference: { ...reference, deviceId: 'other-mac' },
        }),
      ).toBeNull();
      expect(localFile).not.toHaveBeenCalled();
      retiring = true;
      localFile.mockImplementationOnce(async () => {
        controller.abort();
        return {
          deviceId: 'this-mac',
          path: reference.path,
          name: 'image.png',
          mediaType: 'image/png',
          modifiedAt: 1,
          byteLength: 10,
          previewUrl: 'asset://old',
        };
      });
      await expect(
        service.readLocalFile({ documentId: 'd1', reference }),
      ).rejects.toThrow();
      if (stage === 'deviceId') expect(localFile).not.toHaveBeenCalled();
      expect(connectDevice).not.toHaveBeenCalled();
      expect(h.agent.listSessions).not.toHaveBeenCalled();
    } finally {
      service.dispose();
    }
  },
);

it('does not resolve a helper-produced file without an installed native host', async () => {
  const h = setup();
  h.service.dispose();
  const api = { agent: h.agent } as unknown as Pick<ApiClient, 'agent'>;
  const connectDevice = vi.fn();
  const service = createAgentSessionService({
    api,
    captureRequest: () => ({ api, onDevice: true, getAuthorization: vi.fn() }),
    connectDevice,
    uploadBaseUrl: '',
    getAuthorization: vi.fn(),
  });
  try {
    expect(
      await service.readLocalFile({
        documentId: 'd1',
        reference: { path: '/project/file.png' },
      }),
    ).toBeNull();
    expect(connectDevice).not.toHaveBeenCalled();
  } finally {
    service.dispose();
  }
});

it('shares hosted model reads, keeps the local catalogue separate and retires a stale hosted owner', async () => {
  const agent = mockAgentApi();
  const localModels = vi.fn(async () => ({ models: [device] }));
  const hosted = { agent } as unknown as Pick<ApiClient, 'agent'>;
  const local = {
    agent: { ...agent, listModels: localModels },
  } as unknown as Pick<ApiClient, 'agent'>;
  let owner = new AbortController();
  const connectDevice = vi.fn(async () => connected);
  const captureRequest = vi.fn((documentId?: string) => {
    const onDevice = documentId === 'local-document';
    return {
      api: onDevice ? local : hosted,
      ...(onDevice ? { onDevice: true as const } : {}),
      signal: owner.signal,
      getAuthorization: vi.fn(),
    };
  });
  const service = createAgentSessionService({
    api: hosted,
    captureRequest,
    connectDevice,
    getAuthorization: vi.fn(),
    uploadBaseUrl: '',
  });
  try {
    const hostedCatalog = await service.listModels('hosted-document');
    expect(captureRequest).toHaveBeenLastCalledWith(
      'hosted-document',
      undefined,
    );
    expect(hostedCatalog.models).toEqual([device, crystal]);
    expect(await service.queries.models()).toBe(hostedCatalog);
    expect(await service.listModels()).toBe(hostedCatalog);
    expect(service.queries.modelsOptions('hosted-document').queryKey).toEqual(
      service.queries.modelsOptions().queryKey,
    );

    const localCatalog = await service.listModels('local-document');
    expect(localCatalog.models).toEqual([device]);
    expect(
      await service.queries.models('local-document', undefined, true),
    ).toBe(localCatalog);
    expect(await service.listModels()).toBe(hostedCatalog);
    expect(agent.listModels).toHaveBeenCalledOnce();
    expect(localModels).toHaveBeenCalledOnce();
    expect(connectDevice).toHaveBeenCalledOnce();
    expect(service.queries.ownerRevision()).toBe(0);

    const draft = service.drafts.get('doc', null, 'Old owner');
    owner = new AbortController();
    agent.listModels.mockResolvedValueOnce({ models: [crystal] });
    expect((await service.listModels()).models).toEqual([crystal]);
    expect(agent.listModels).toHaveBeenCalledTimes(2);
    expect(draft.store.getState().text).toBe('');
    expect(service.queries.ownerRevision()).toBe(1);
  } finally {
    service.dispose();
  }
});

it('routes cached sessions with the same raw document ID to their captured local libraries', async () => {
  const h = setup();
  h.service.dispose();
  const firstSessions = vi.fn(async () => ({
    sessions: [{ ...summary, sessionId: 'first-library-chat' }],
  }));
  const secondSessions = vi.fn(async () => ({
    sessions: [{ ...summary, sessionId: 'second-library-chat' }],
  }));
  const api = { agent: h.agent } as unknown as Pick<ApiClient, 'agent'>;
  const capture = vi.fn((_documentId?: string, libraryId?: string) => ({
    api: {
      agent: {
        ...h.agent,
        listSessions: libraryId === 'first' ? firstSessions : secondSessions,
      },
    } as unknown as Pick<ApiClient, 'agent'>,
    onDevice: true as const,
    getAuthorization: vi.fn(),
  }));
  const waitForDocument = vi.fn(async () => {});
  const service = createAgentSessionService({
    api,
    captureRequest: capture,
    connectDevice: vi.fn(),
    waitForDocument,
    getAuthorization: vi.fn(),
    uploadBaseUrl: '',
  });
  try {
    const first = await service.listSessions('d1', 'first');
    const second = await service.listSessions('d1', 'second');
    expect(first[0]?.sessionId).toBe('first-library-chat');
    expect(second[0]?.sessionId).toBe('second-library-chat');
    expect(await service.queries.sessions('d1', 'first')).toBe(first);
    expect(await service.queries.sessions('d1', 'second')).toBe(second);
    expect(firstSessions).toHaveBeenCalledOnce();
    expect(secondSessions).toHaveBeenCalledOnce();
    expect(capture).toHaveBeenCalledWith('d1', 'first');
    expect(capture).toHaveBeenCalledWith('d1', 'second');
    expect(waitForDocument).toHaveBeenCalledTimes(2);
  } finally {
    service.dispose();
  }
});

it('publishes background project changes to readers of the same captured document origin', async () => {
  const h = setup();
  h.service.dispose();
  const { agent } = h;
  const owner = new AbortController();
  const service = createAgentSessionService({
    api: { agent } as unknown as Pick<ApiClient, 'agent'>,
    captureRequest: (documentId) => ({
      api: { agent } as unknown as Pick<ApiClient, 'agent'>,
      eventScope: `hosted:owner:${documentId}`,
      signal: owner.signal,
      getAuthorization: vi.fn(),
    }),
    connectDevice: async () => connected,
    getAuthorization: vi.fn(),
    uploadBaseUrl: '',
  });
  const updated = vi.fn();
  const otherDocument = vi.fn();
  const releaseProjects = service.subscribeProjectChanges('d1', updated);
  const releaseOther = service.subscribeProjectChanges('d2', otherDocument);
  await service.createSession({ documentId: 'd1', model: crystal });
  agent.events.mockImplementation(
    async (_: unknown, { signal }: { signal: AbortSignal }) =>
      (async function* () {
        yield {
          seq: 1,
          turnId: 't1',
          sessionPath: [],
          createdAt: '2026-11-04T12:00:00Z',
          payload: {
            kind: 'tool.completed',
            toolCallId: 'project-call',
            name: 'code_project',
            subject: null,
            count: 0,
            changedIds: [],
            lint: null,
          },
        } satisfies AgentSessionEvent;
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
      })(),
  );
  const releaseBackground = service.timelines.subscribe('s1', () => {});
  try {
    await vi.waitFor(() => expect(updated).toHaveBeenCalledOnce());
    expect(otherDocument).not.toHaveBeenCalled();
  } finally {
    releaseProjects();
    releaseOther();
    releaseBackground();
    service.dispose();
  }
});

it('waits for the original document before reading its hosted chat catalogue', async () => {
  const h = setup();
  h.service.dispose();
  let release!: () => void;
  const waitForDocument = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const service = createAgentSessionService({
    api: { agent: h.agent } as unknown as Pick<ApiClient, 'agent'>,
    connectDevice: async () => connected,
    waitForDocument,
    getAuthorization: async () => ({
      credential: 'c',
      credentials: 'include',
      headers: {},
    }),
    uploadBaseUrl: '',
  });
  try {
    const pending = service.listSessions('d1');
    await vi.waitFor(() => expect(waitForDocument).toHaveBeenCalledWith('d1'));
    expect(h.agent.listSessions).not.toHaveBeenCalled();
    release();
    expect(await pending).toEqual([summary]);
    expect(h.agent.listSessions).toHaveBeenCalledOnce();
  } finally {
    service.dispose();
  }
});
