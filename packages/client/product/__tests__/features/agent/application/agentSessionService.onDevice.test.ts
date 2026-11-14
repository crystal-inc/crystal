import { expect, it, vi } from 'vitest';
import { ORPCError } from '@orpc/client';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { runProjectPreviewTask } from '@/features/editor/core/code-projects/startProjectPreviewRecovery';
import { startAgentChat } from '@/features/agent/application/startAgentChat';
import type {
  AgentSessionModelOption,
  AgentSessionSummary,
  AgentSessionStreamItem,
} from '@repo/api-contracts';
import type { AiDeviceConnection } from '@/features/ai-agent/aiExecutionService';
import {
  createAgentSessionService,
  type AgentRequestCapture,
} from '@/features/agent/application/agentSessionService';
import type { ApiClient } from '@/shared/api/client';
import { fakeAgentEventsMany } from '../_agentEventsMany';

const deviceModel: AgentSessionModelOption = {
  id: 'device:claude-code:sonnet',
  displayName: 'Claude Code',
  executionLocation: 'device',
  availability: 'available',
  vision: false,
};
const crystalModel: AgentSessionModelOption = {
  id: 'crystal:e2e:scripted',
  displayName: 'Crystal',
  executionLocation: 'crystal',
  availability: 'available',
  vision: false,
};
const localSummary: AgentSessionSummary = {
  sessionId: 'local-session',
  documentId: 'local-doc',
  model: { id: deviceModel.id, executionLocation: 'device' },
  title: null,
  lastTurn: null,
  createdAt: '2026-10-30T10:00:00.000Z',
};
const authorization = async () => ({
  credential: '',
  credentials: 'omit' as const,
  headers: {},
});

function agentApi(models: AgentSessionModelOption[]) {
  const events = vi.fn(
    async (
      _input: { sessionId: string; sinceSeq: number },
      { signal }: { signal: AbortSignal },
    ) =>
      (async function* (): AsyncIterable<AgentSessionStreamItem> {
        yield { kind: 'caught-up', seq: 0 };
        if (!signal.aborted)
          await new Promise<void>((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          );
      })(),
  );
  return {
    listModels: vi.fn(async () => ({ models })),
    listSessions: vi.fn(async () => ({ sessions: [localSummary] })),
    rebindSession: vi.fn(async () => ({ connected: true })),
    createSession: vi.fn(async () => localSummary),
    sendMessage: vi.fn(async (_input: import('@repo/api-contracts').AgentSendMessageInput) => ({ turnId: 'turn-1' })),
    cancelTurn: vi.fn(async () => ({ result: 'requested' as const })),
    pauseTurn: vi.fn(async () => ({ result: 'requested' as const })),
    events,
    eventsMany: fakeAgentEventsMany(events),
  };
}

function setup(
  file?: import('@repo/api-contracts').AgentLocalFile,
  mixed = false,
) {
  const localFile = vi.fn(async () => file ?? null);
  const local = agentApi([deviceModel]);
  const hosted = agentApi([crystalModel]);
  const owner = new AbortController();
  let lifetime = new AbortController();
  const connectDevice = vi.fn(
    async (): Promise<AiDeviceConnection> => ({
      kind: 'connected',
      deviceId: 'mac',
      connectionId: 'c1',
    }),
  );
  let deviceListener:
    | ((device: Extract<AiDeviceConnection, { kind: 'connected' }>) => void)
    | undefined;
  const capture = (documentId?: string): AgentRequestCapture =>
    documentId === 'local-doc'
      ? {
          api: { agent: local } as unknown as Pick<ApiClient, 'agent'>,
          getAuthorization: authorization,
          signal: lifetime.signal,
          onDevice: true,
        }
      : {
          api: { agent: hosted } as unknown as Pick<ApiClient, 'agent'>,
          getAuthorization: authorization,
          signal: owner.signal,
        };
  const service = createAgentSessionService({
    captureRequest: capture,
    ...(mixed ? { captureOnDeviceRequest: () => capture('local-doc') } : {}),
    ...(file
      ? {
          localDevice: () => ({
            localFile,
            deviceId: async () => file.deviceId,
          }),
        }
      : {}),
    api: { agent: hosted } as unknown as Pick<ApiClient, 'agent'>,
    connectDevice,
    discoverDeviceModels: vi.fn(async () => []),
    getDeviceConnectionStatus: () => 'lost',
    reconnectDelaysMs: [1],
    subscribeDeviceConnected: (listener) => {
      deviceListener = listener;
      return () => undefined;
    },
    uploadBaseUrl: 'https://api.crystal.design',
    getAuthorization: authorization,
    rebindRetryDelayMs: 0,
  });
  return {
    service,
    localFile,
    local,
    hosted,
    connectDevice,
    replaceLocalCapture: () => {
      lifetime.abort();
      lifetime = new AbortController();
    },
    emitDevice: () =>
      deviceListener?.({
        kind: 'connected',
        deviceId: 'mac',
        connectionId: 'c2',
      }),
  };
}

it('runs a preview task through the local agent and waits for its terminal event', async () => {
  const h = setup();
  const doc = await WorkspaceTesting.open({ workspaceId: 'local-doc' });
  setCurrentDoc(doc);
  const canvasPending = vi.spyOn(h.service.canvas, 'notePending');
  h.local.events.mockImplementation(async function openPreviewTaskEvents() {
    return (async function* (): AsyncIterable<AgentSessionStreamItem> {
      const event = {
        turnId: 'turn-1',
        sessionPath: [],
        createdAt: '2026-10-30T10:00:00.000Z',
      };
      yield { ...event, seq: 1, payload: { kind: 'turn.started', ordinal: 1 } };
      yield { ...event, seq: 2, payload: { kind: 'turn.completed' } };
    })();
  });
  try {
    await runProjectPreviewTask(
      h.service,
      deviceModel,
      'Start the preview',
      new AbortController().signal,
      (text, modelId, signal, presentation) => {
        expect(modelId).toBe(deviceModel.id);
        return startAgentChat(h.service, {
          documentId: doc.id,
          model: deviceModel,
          text,
          signal,
          presentation,
          editorContext: { pageId: null, selectedIds: [] },
        });
      },
    );
    expect(h.local.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: doc.id }),
    );
    expect(h.local.createSession).not.toHaveBeenCalledWith(
      expect.objectContaining({ purpose: 'project-preview' }),
    );
    expect(h.local.sendMessage).toHaveBeenCalledOnce();
    expect(h.local.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        presentation: 'hidden',
        text: 'Start the preview',
      }),
    );
    expect(canvasPending).toHaveBeenCalled();
    expect(h.hosted.createSession).not.toHaveBeenCalled();
  } finally {
    h.service.dispose();
    setCurrentDoc(null);
    await doc.destroy();
  }
});

it('lists the device agent models of a local document without a device connection', async () => {
  const h = setup();
  const catalog = await h.service.listModels('local-doc');
  expect(catalog).toEqual({ models: [deviceModel], diagnostics: [] });
  expect(h.local.listModels).toHaveBeenCalledWith(
    {},
    { signal: expect.any(AbortSignal) },
  );
  expect(h.connectDevice).not.toHaveBeenCalled();
  expect(h.hosted.listModels).not.toHaveBeenCalled();
  h.service.dispose();
});

it('creates and drives an on-device session without connecting or rebinding a device', async () => {
  const h = setup();
  await h.service.createSession({
    documentId: 'local-doc',
    model: deviceModel,
  });
  expect(h.local.createSession).toHaveBeenCalledWith({
    documentId: 'local-doc',
    model: expect.objectContaining({
      kind: 'device',
      offeringId: deviceModel.id,
    }),
  });
  await h.service.sendMessage({
    documentId: 'local-doc',
    sessionId: 'local-session',
    text: 'Make a card',
    editorContext: { pageId: 'p1', selectedIds: [] },
  });
  expect(h.local.sendMessage).toHaveBeenCalledTimes(1);
  expect(h.local.rebindSession).not.toHaveBeenCalled();
  expect(h.connectDevice).not.toHaveBeenCalled();
  h.emitDevice();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(h.local.rebindSession).not.toHaveBeenCalled();
  h.service.dispose();
});

it.each([false, true])('waits for the exact paused turn to end before sending (model changed: %s)', async (switchModel) => {
  const h = setup();
  const next = { ...deviceModel, id: 'device:codex-cli:gpt-6.1-sol' };
  let publishCancellation!: () => void;
  const cancellation = new Promise<void>((resolve) => {
    publishCancellation = resolve;
  });
  const event = (
    seq: number,
    payload: import('@repo/api-contracts').AgentSessionEventPayload,
  ) => ({
    seq,
    turnId: 'turn-1',
    sessionPath: [],
    createdAt: localSummary.createdAt,
    payload,
  });
  h.local.events.mockImplementation(async (_input, { signal }) =>
    (async function* (): AsyncIterable<AgentSessionStreamItem> {
      yield event(1, { kind: 'turn.queued', ordinal: 1, text: 'Original prompt', attachmentIds: [] });
      yield event(2, { kind: 'turn.paused' });
      yield { kind: 'caught-up', seq: 2 };
      await cancellation;
      if (signal.aborted) return;
      yield event(3, { kind: 'turn.cancelled' });
      if (!signal.aborted)
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true }),
        );
    })(),
  );
  await h.service.createSession({ documentId: 'local-doc', model: deviceModel });
  const release = h.service.timelines.subscribe('local-session', () => {});
  try {
    await vi.waitFor(() => expect(
      h.service.timelines.getSnapshot('local-session').timeline.turns.at(-1)?.phase,
    ).toBe('paused'));
    const replacement = {
      documentId: 'local-doc',
      sessionId: 'local-session',
      ...(switchModel ? { model: next } : {}),
      text: 'Continue',
      editorContext: { pageId: null, selectedIds: [] },
    };
    await expect(h.service.sendMessage({
      ...replacement, replacePausedTurnId: 'another-turn',
    })).rejects.toThrow('AGENT_TURN_ACTIVE');
    expect(h.local.cancelTurn).not.toHaveBeenCalled();

    const sending = h.service.sendMessage({ ...replacement, replacePausedTurnId: 'turn-1' });
    h.local.sendMessage.mockResolvedValue({ turnId: 'turn-2' });
    await vi.waitFor(() => expect(h.local.cancelTurn).toHaveBeenCalledExactlyOnceWith({ turnId: 'turn-1' }));
    expect(h.local.sendMessage).not.toHaveBeenCalled();
    publishCancellation();
    await sending;
    expect(h.local.sendMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      sessionId: 'local-session',
      text: 'Continue',
      ...(switchModel ? {
        model: expect.objectContaining({ kind: 'device', offeringId: next.id }),
      } : {}),
    }));
    if (!switchModel) expect(h.local.sendMessage.mock.calls[0]?.[0]).not.toHaveProperty('model');
  } finally {
    publishCancellation();
    release();
    h.service.dispose();
  }
});

it('rejects unreadable local attachments before sending a device message', async () => {
  const h = setup();
  await h.service.createSession({
    documentId: 'local-doc',
    model: deviceModel,
  });
  await expect(
    h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Look',
      editorContext: { pageId: 'p1', selectedIds: [] },
      attachments: [
        { id: 'a', name: 'x.png', kind: 'file', url: 'https://x' } as never,
      ],
    }),
  ).rejects.toThrow('ATTACHMENT_UPLOAD_UNREADABLE');
  expect(h.local.sendMessage).not.toHaveBeenCalled();
  h.service.dispose();
});

it('keeps hosted drafts while the same user works on a local document', async () => {
  const h = setup();
  await h.service.listModels();
  const draft = h.service.drafts.get('hosted-doc', null, 'Unsent');
  await h.service.listModels('local-doc');
  await h.service.listModels();
  expect(h.service.drafts.get('hosted-doc', null)).toBe(draft);
  expect(draft.store.getState().text).toBe('Unsent');
  h.service.dispose();
});

it('local history Retry ignores a lost hosted relay and never resends the prompt', async () => {
  const h = setup();
  try {
    await h.service.createSession({
      documentId: 'local-doc',
      model: deviceModel,
    });
    await h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Original prompt',
      editorContext: {
        pageId: 'original-page',
        selectedIds: ['original-selection'],
      },
    });
    expect(h.service.getConnectionStatus('local-session')).toBe('idle');
    await h.service.retryConnection('local-session');
    await h.service.retryConnection(null, 'local-doc');
    expect(h.connectDevice).not.toHaveBeenCalled();
    expect(h.local.rebindSession).not.toHaveBeenCalled();
    expect(h.local.sendMessage).toHaveBeenCalledOnce();
  } finally {
    h.service.dispose();
  }
});

it('first hosted capture preserves the local conversation and its pending Stop', async () => {
  const h = setup();
  try {
    await h.service.createSession({
      documentId: 'local-doc',
      model: deviceModel,
    });
    await h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Original prompt',
      editorContext: { pageId: null, selectedIds: [] },
    });
    h.local.cancelTurn.mockRejectedValueOnce(new TypeError('transport failed'));
    await h.service.cancelTurn('turn-1');
    await h.service.listModels();
    expect(h.service.isStopping('turn-1')).toBe(true);
    await h.service.retryConnection('local-session');
    expect(h.local.cancelTurn).toHaveBeenCalledTimes(2);
    expect(h.hosted.cancelTurn).not.toHaveBeenCalled();
    expect(h.local.sendMessage).toHaveBeenCalledOnce();
  } finally {
    h.service.dispose();
  }
});

it.each([
  ['a helper without pause', new ORPCError('NOT_FOUND')],
  ['a helper that refuses pause', new ORPCError('AGENT_INPUT_INVALID')],
])('Stop cancels the turn when %s answers the pause', async (_name, refusal) => {
  const h = setup();
  try {
    await h.service.createSession({
      documentId: 'local-doc',
      model: deviceModel,
    });
    await h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Original prompt',
      editorContext: { pageId: null, selectedIds: [] },
    });
    h.local.pauseTurn.mockRejectedValueOnce(refusal);
    await expect(h.service.pauseTurn!('turn-1')).resolves.toBe('requested');
    expect(h.local.pauseTurn).toHaveBeenCalledOnce();
    expect(h.local.cancelTurn).toHaveBeenCalledWith({ turnId: 'turn-1' });
    expect(h.service.isStopping('turn-1')).toBe(true);
  } finally {
    h.service.dispose();
  }
});

it('retiring a local document capture releases its failed Stop before replacement history opens', async () => {
  const h = setup();
  try {
    await h.service.createSession({
      documentId: 'local-doc',
      model: deviceModel,
    });
    await h.service.sendMessage({
      documentId: 'local-doc',
      sessionId: 'local-session',
      text: 'Original prompt',
      editorContext: { pageId: null, selectedIds: [] },
    });
    h.local.cancelTurn.mockRejectedValueOnce(new TypeError('transport failed'));
    await h.service.cancelTurn('turn-1');
    expect(h.service.isStopping('turn-1')).toBe(true);
    h.replaceLocalCapture();
    expect(h.service.isStopping('turn-1')).toBe(false);
    h.service.openReader!('local-doc', 'local-session', 'replacement-library');
    const release = h.service.timelines.subscribe('local-session', () => {});
    await vi.waitFor(() => expect(h.local.events).toHaveBeenCalled());
    expect(h.local.cancelTurn).toHaveBeenCalledOnce();
    expect(h.local.sendMessage).toHaveBeenCalledOnce();
    release();
  } finally {
    h.service.dispose();
  }
});

it('on-device event outages exhaust retries and explicit Retry reopens the same history', async () => {
  const h = setup();
  try {
    await h.service.listSessions('local-doc');
    h.local.events.mockRejectedValue(new TypeError('helper stream failed'));
    const release = h.service.timelines.subscribe('local-session', () => {});
    await vi.waitFor(() =>
      expect(h.service.timelines.getSnapshot('local-session').connection).toBe(
        'lost',
      ),
    );
    expect(h.local.events).toHaveBeenCalledTimes(2);
    await h.service.retryConnection('local-session');
    await vi.waitFor(() => expect(h.local.events).toHaveBeenCalledTimes(4));
    expect(
      h.local.events.mock.calls.every(([input]) => input.sinceSeq === 0),
    ).toBe(true);
    expect(h.local.sendMessage).not.toHaveBeenCalled();
    expect(h.local.rebindSession).not.toHaveBeenCalled();
    expect(h.connectDevice).not.toHaveBeenCalled();
    release();
  } finally {
    h.service.dispose();
  }
});

it.each(['inode/directory', 'text/plain'])(
  'sends picked %s as registered local context without materializing bytes',
  async (mediaType) => {
    const file = {
      deviceId: 'mac',
      path: '/Users/test/references',
      name: 'references',
      mediaType,
      byteLength: 0,
      modifiedAt: 1000,
    };
    const h = setup(file);
    const toFile = vi.fn(async () => {
      throw new Error('Must not materialize');
    });
    try {
      await h.service.createSession({
        documentId: 'local-doc',
        model: deviceModel,
      });
      const kind = mediaType === 'inode/directory' ? 'folder' : 'file';
      await h.service.sendMessage({
        documentId: 'local-doc',
        sessionId: 'local-session',
        text: 'Use [F1]',
        editorContext: { pageId: 'p1', selectedIds: [] },
        attachments: [
          {
            id: 'picked',
            name: file.name,
            path: file.path,
            kind,
            ...(kind === 'file' ? { file: { name: file.name, toFile } } : {}),
          },
        ],
      });
      expect(h.localFile).toHaveBeenCalledWith({
        action: 'register',
        path: file.path,
        kind: kind === 'folder' ? 'directory' : 'file',
      });
      expect(h.local.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          localFiles: [file],
          fileMentions: [
            {
              id: 'F1',
              name: file.name,
              kind,
              source: { kind: 'local-file', path: file.path },
            },
          ],
          attachmentIds: [],
        }),
      );
      expect(toFile).not.toHaveBeenCalled();
      expect(h.connectDevice).not.toHaveBeenCalled();
    } finally {
      h.service.dispose();
    }
  },
);

it.each(['folder', 'file'] as const)(
  'rejects a selected %s replaced by the other entry kind before sending',
  async (kind) => {
    const file = {
      deviceId: 'mac',
      path: '/Users/test/context',
      name: 'context',
      mediaType: kind === 'folder' ? 'text/plain' : 'inode/directory',
      byteLength: 0,
      modifiedAt: 1000,
    };
    const h = setup(file);
    try {
      await h.service.createSession({
        documentId: 'local-doc',
        model: deviceModel,
      });
      await expect(
        h.service.sendMessage({
          documentId: 'local-doc',
          sessionId: 'local-session',
          text: 'Use context',
          editorContext: { pageId: 'p1', selectedIds: [] },
          attachments: [
            { id: 'picked', kind, name: file.name, path: file.path },
          ],
        }),
      ).rejects.toThrow('ATTACHMENT_UPLOAD_UNREADABLE');
      expect(h.local.sendMessage).not.toHaveBeenCalled();
    } finally {
      h.service.dispose();
    }
  },
);

it('offers native CLIs and hosted models without contacting the server device bridge', async () => {
  const h = setup(undefined, true);
  try {
    expect((await h.service.listModels('hosted-doc')).models).toEqual([
      crystalModel,
      deviceModel,
    ]);
    expect(h.connectDevice).not.toHaveBeenCalled();
  } finally {
    h.service.dispose();
  }
});

it('pins new hosted-document CLI chats to the helper and existing CLI history to the server', async () => {
  const folder = {
    deviceId: 'mac',
    path: '/Users/test/Project',
    name: 'Project',
    mediaType: 'inode/directory',
    byteLength: 0,
    modifiedAt: 1000,
  };
  const h = setup(folder, true);
  const doc = await WorkspaceTesting.open({ workspaceId: 'hosted-doc' });
  const local = { ...localSummary, documentId: doc.id };
  const old = {
    ...local,
    sessionId: 'old-server-chat',
    createdAt: '2026-10-29T10:00:00.000Z',
  };
  const hosted = {
    ...local,
    sessionId: 'crystal-chat',
    model: {
      id: crystalModel.id,
      executionLocation: crystalModel.executionLocation,
    },
  };
  h.local.createSession.mockResolvedValue(local);
  h.local.listSessions.mockResolvedValue({ sessions: [local] });
  h.hosted.createSession.mockResolvedValue(hosted);
  h.hosted.listSessions.mockResolvedValue({ sessions: [old] });
  h.local.sendMessage.mockResolvedValue({ turnId: 'local-turn' });
  h.hosted.sendMessage.mockResolvedValue({ turnId: 'server-turn' });
  setCurrentDoc(doc);
  try {
    expect(await h.service.listSessions(doc.id)).toEqual([local, old]);
    const launch = h.service.captureLaunch(doc.id);
    const prompt = {
      documentId: doc.id,
      text: 'Keep this CLI prompt on the device',
      editorContext: { pageId: null, selectedIds: [] },
    };
    const opened = await launch.createSession({
      documentId: doc.id,
      model: deviceModel,
    });
    await launch.sendMessage({
      ...prompt,
      sessionId: opened.sessionId,
      attachments: [
        { id: 'project', name: folder.name, kind: 'folder', path: folder.path },
      ],
    });
    await h.service.sendMessage({ ...prompt, sessionId: opened.sessionId });
    await h.service.cancelTurn('local-turn');
    expect(h.local.sendMessage).toHaveBeenCalledTimes(2);
    expect(h.localFile).toHaveBeenCalledWith({
      action: 'register',
      path: folder.path,
      kind: 'directory',
    });
    expect(h.local.sendMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        attachmentIds: [],
        localFiles: [folder],
        fileMentions: [
          {
            id: 'F1',
            name: folder.name,
            kind: 'folder',
            source: { kind: 'local-file', path: folder.path },
          },
        ],
      }),
    );
    expect(h.local.cancelTurn).toHaveBeenCalledWith({ turnId: 'local-turn' });
    expect(h.hosted.sendMessage).not.toHaveBeenCalled();

    h.service.openReader!(doc.id, old.sessionId);
    const release = h.service.timelines.subscribe(old.sessionId, () => {});
    try {
      await vi.waitFor(() => expect(h.hosted.events).toHaveBeenCalled());
      await h.service.sendMessage({
        ...prompt,
        sessionId: old.sessionId,
        text: 'Continue legacy history',
      });
      await h.service.cancelTurn('server-turn');
      expect(h.hosted.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: old.sessionId }),
      );
      expect(h.hosted.rebindSession).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: old.sessionId }),
      );
      expect(h.hosted.cancelTurn).toHaveBeenCalledWith({
        turnId: 'server-turn',
      });
    } finally {
      release();
    }
    expect(
      await launch.createSession({ documentId: doc.id, model: crystalModel }),
    ).toEqual(hosted);
    expect(h.hosted.createSession).toHaveBeenCalledWith({
      documentId: doc.id,
      model: { kind: 'crystal', modelId: crystalModel.id },
    });
  } finally {
    h.service.dispose();
    setCurrentDoc(null);
    await doc.destroy();
  }
});

it('retains server history and never falls back to sending a native CLI prompt to the server when the helper fails', async () => {
  const h = setup(undefined, true);
  const old = {
    ...localSummary,
    documentId: 'hosted-doc',
    sessionId: 'old-server-chat',
  };
  h.hosted.listSessions.mockResolvedValue({ sessions: [old] });
  h.local.listSessions.mockRejectedValue(new Error('Helper unavailable'));
  h.local.createSession.mockRejectedValue(new Error('Helper unavailable'));
  try {
    expect(await h.service.listSessions(old.documentId)).toEqual([old]);
    await expect(
      h.service.createSession({
        documentId: old.documentId,
        model: deviceModel,
      }),
    ).rejects.toThrow('Helper unavailable');
    expect(h.hosted.createSession).not.toHaveBeenCalled();
  } finally {
    h.service.dispose();
  }
});

it('opens a native CLI conversation link before the combined chat list has loaded', async () => {
  const h = setup(undefined, true);
  const local = { ...localSummary, documentId: 'hosted-doc' };
  h.local.listSessions.mockResolvedValue({ sessions: [local] });
  h.hosted.listSessions.mockResolvedValue({ sessions: [] });
  h.service.openReader!(local.documentId, local.sessionId);
  const release = h.service.timelines.subscribe(local.sessionId, () => {});
  try {
    await vi.waitFor(() => expect(h.local.events).toHaveBeenCalled());
    expect(h.hosted.events).not.toHaveBeenCalled();
  } finally {
    release();
    h.service.dispose();
  }
});

it('opens an older Hosted conversation link outside the history list limit', async () => {
  const h = setup(undefined, true);
  h.local.listSessions.mockResolvedValue({ sessions: [] });
  h.hosted.listSessions.mockResolvedValue({ sessions: [] });
  h.service.openReader!('hosted-doc', 'older-chat');
  const release = h.service.timelines.subscribe('older-chat', () => {});
  try {
    await vi.waitFor(() =>
      expect(
        h.service.timelines.getSnapshot('older-chat').readyAtMs,
      ).toBeDefined(),
    );
    expect(h.local.events).not.toHaveBeenCalled();
    await h.service.sendMessage({
      documentId: 'hosted-doc',
      sessionId: 'older-chat',
      text: 'Continue the server chat',
      editorContext: { pageId: null, selectedIds: [] },
    });
    expect(h.hosted.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'older-chat' }),
    );
  } finally {
    release();
    h.service.dispose();
  }
});

it('returns server history after the native lookup deadline even if the helper has not replied', async () => {
  const h = setup(undefined, true);
  const hosted = {
    ...localSummary,
    documentId: 'hosted-doc',
    sessionId: 'old-server-chat',
  };
  h.hosted.listSessions.mockResolvedValue({ sessions: [hosted] });
  h.local.listSessions.mockReturnValue(new Promise(() => {}));
  const deadline = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValueOnce(deadline.signal);
  try {
    const listed = h.service.listSessions(hosted.documentId);
    deadline.abort();
    expect(await listed).toEqual([hosted]);
  } finally {
    timeout.mockRestore();
    h.service.dispose();
  }
});
