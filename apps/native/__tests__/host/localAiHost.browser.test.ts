import { expect, it, vi } from 'vitest';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { createBrowserToolExecution } from '@/features/editor/core/browser/browserToolExecution';
import { createNativeLocalAiHost } from '../../src/host/localAiHost';

const OPEN = { action: 'open' as const, url: 'https://example.com/' };

function setup() {
  const invoke = vi.fn(async () => null);
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  return { host, invoke };
}
it('executes the registered local browser without a broker connection', async () => {
  const { host, invoke } = setup();
  const execute = vi.fn(async () => ({ result: { views: [] } }));
  host.registerBrowserWorkspace!('doc', 'owner', execute);
  await host.bindPrincipal('owner');
  await expect(
    host.executeBrowserWorkspace!('doc', 'owner', OPEN, 'op'),
  ).resolves.toEqual({ result: { views: [] } });
  expect(execute).toHaveBeenCalledWith(OPEN, 'op', expect.any(AbortSignal));
  expect(invoke.mock.calls).toHaveLength(1);
});
it('answers a 1.0.0 browser view request without executing it', async () => {
  const { host } = setup();
  const execute = vi.fn(async () => ({ result: { views: [] } }));
  host.registerBrowserWorkspace!('doc', 'owner', execute);
  await host.bindPrincipal('owner');
  await expect(
    host.executeBrowserWorkspace!('doc', 'owner', { action: 'list' }, 'op'),
  ).resolves.toEqual({ result: { views: [] } });
  await expect(
    host.executeBrowserWorkspace!(
      'doc',
      'owner',
      { action: 'screenshot', viewId: 'view' },
      'op',
    ),
  ).rejects.toThrow('unknown-view');
  await expect(
    host.executeBrowserWorkspace!(
      'doc',
      'owner',
      { action: 'open', url: 'https://example.com/', viewId: 'view' },
      'op',
    ),
  ).rejects.toThrow('unknown-view');
  expect(execute).not.toHaveBeenCalled();
});
it('rejects missing, foreign and detached browser workspaces before execution', async () => {
  const { host } = setup();
  const execute = vi.fn(async () => ({ result: { views: [] } }));
  const stop = host.registerBrowserWorkspace!('doc', 'owner', execute);
  await host.bindPrincipal('owner');
  await expect(
    host.executeBrowserWorkspace!('missing', 'owner', OPEN, 'op'),
  ).rejects.toThrow('workspace-unavailable');
  await expect(
    host.executeBrowserWorkspace!('doc', 'other', OPEN, 'op'),
  ).rejects.toThrow('workspace-unavailable');
  stop();
  await expect(
    host.executeBrowserWorkspace!('doc', 'owner', OPEN, 'op'),
  ).rejects.toThrow('workspace-unavailable');
  expect(execute).not.toHaveBeenCalled();
});
it.each(['abort', 'detach', 'replace'] as const)(
  'rejects pending browser work on %s and discards late results',
  async (mode) => {
    const { host } = setup();
    let finish!: (value: { result: { views: [] } }) => void;
    const execute = vi.fn(
      () =>
        new Promise<{ result: { views: [] } }>((resolve) => {
          finish = resolve;
        }),
    );
    const stop = host.registerBrowserWorkspace!('doc', 'owner', execute);
    await host.bindPrincipal('owner');
    const controller = new AbortController();
    const pending = host.executeBrowserWorkspace!(
      'doc',
      'owner',
      OPEN,
      'op',
      controller.signal,
    );
    const rejected = expect(pending).rejects.toBeInstanceOf(Error);
    if (mode === 'abort') controller.abort(new Error('cancelled'));
    else if (mode === 'detach') stop();
    else await host.bindPrincipal('other');
    await rejected;
    finish({ result: { views: [] } });
  },
);
it('opens a local project in the registered pane once and rejects foreign or detached projects', async () => {
  const { host } = setup();
  const open = vi.fn();
  const stop = host.registerCodeProjectWorkspace!('doc', 'owner', open);
  await host.bindPrincipal('owner');
  const project = {
    id: 'project',
    workspaceId: 'doc',
    name: 'Preview',
    directory: '/tmp/project',
    status: 'ready' as const,
  };
  await host.openCodeProjectPreview!(
    'doc',
    'owner',
    project,
    new AbortController().signal,
  );
  expect(open).toHaveBeenCalledTimes(1);
  await expect(
    host.openCodeProjectPreview!('doc', 'owner', {
      ...project,
      workspaceId: 'other',
    }),
  ).rejects.toThrow('INVALID_PROJECT_RESULT');
  stop();
  await expect(
    host.openCodeProjectPreview!('doc', 'owner', project),
  ).rejects.toThrow('workspace-unavailable');
  expect(open).toHaveBeenCalledTimes(1);
});

it('rejects foreign preview principals before opening and cancels a pending preview on detach', async () => {
  const { host } = setup();
  let finish!: () => void;
  const open = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const stop = host.registerCodeProjectWorkspace!('doc', 'owner', open);
  await host.bindPrincipal('owner');
  const project = {
    id: 'project',
    workspaceId: 'doc',
    name: 'Preview',
    directory: '/tmp/project',
    status: 'ready' as const,
  };
  await expect(
    host.openCodeProjectPreview!('doc', 'other', project),
  ).rejects.toThrow('workspace-unavailable');
  expect(open).not.toHaveBeenCalled();
  const pending = host.openCodeProjectPreview!('doc', 'owner', project);
  const rejected = expect(pending).rejects.toBeInstanceOf(Error);
  stop();
  await rejected;
  finish();
});

it('keeps the original Pro assignment identity fence after an unbind and same-owner rebind', async () => {
  let receive!: (value: unknown) => void;
  let requestId: unknown;
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command === 'local_ai_execute') {
        receive = (args?.channel as { onmessage(value: unknown): void })
          .onmessage;
        requestId = args?.requestId;
      }
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  const execute = vi.fn(async () => ({ result: { views: [] } }));
  host.registerBrowserWorkspace!('doc', 'owner', execute);
  await host.bindPrincipal('owner');
  const fence = {
    assignmentId: 'assignment',
    connectionId: 'connection',
    generation: 1,
  };
  const command = {
    kind: 'browser.execute' as const,
    workspaceId: 'doc',
    operationId: 'op',
    input: OPEN,
  };
  const controller = new AbortController();
  const pending = host
    .execute(
      {
        fence,
        principalId: 'owner',
        deviceId: 'device',
        offeringId: 'offering',
        command,
      },
      controller.signal,
    )
    .next();
  const rejected = expect(pending).rejects.toBeInstanceOf(Error);
  await vi.waitFor(() => expect(receive).toBeTypeOf('function'));
  await host.bindPrincipal(null);
  await host.bindPrincipal('owner');
  receive({
    version: 1,
    requestId,
    sequence: 0,
    payload: {
      ...command,
      kind: 'browser-request',
      requestToken: 'token',
      fence,
    },
  });
  try {
    // Native executor admission is synchronous, before its first I/O await.
    expect(execute).not.toHaveBeenCalled();
  } finally {
    controller.abort(new Error('connection retired'));
    await rejected;
  }
});

it('the local native host runs open through the registered executor and answers 1.0.0 list itself', async () => {
  const image = { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=' };
  const captureScreenshot = vi.fn(async () => ({ ok: true as const, image }));
  const invoke = vi.fn(async (command: string) => {
    if (command !== 'local_ai_bind_principal')
      throw new Error(`unexpected broker call: ${command}`);
    return null;
  });
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  const execute = createBrowserToolExecution({
    assertAccess() {},
    host: { captureScreenshot },
  });
  host.registerBrowserWorkspace!('workspace', 'owner', execute);
  await host.bindPrincipal('owner');
  await expect(
    host.executeBrowserWorkspace!(
      'workspace',
      'owner',
      { action: 'list' },
      'list',
    ),
  ).resolves.toEqual({ result: { views: [] } });
  const opened = await host.executeBrowserWorkspace!(
    'workspace',
    'owner',
    { action: 'open', url: 'https://example.com' },
    'operation',
  );
  expect(opened.image).toEqual(image);
  expect(captureScreenshot).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('binds both native identities for a Free local browser call', async () => {
  const bindCalls: string[] = [];
  const serverFetch = vi.spyOn(globalThis, 'fetch');
  try {
    const ai = createNativeLocalAiHost(
      async (command, args) => {
        if (command === 'local_ai_bind_principal')
          bindCalls.push(`ai:${args?.principalId}`);
        else throw new Error(`unexpected native command: ${command}`);
        return null;
      },
      (onmessage) => ({ onmessage }),
    );
    ai.registerBrowserWorkspace!(
      'doc',
      'owner',
      createBrowserToolExecution({
        assertAccess() {},
        host: { captureScreenshot: undefined },
      }),
    );
    const lease = createHelperPrincipalLease({
      ai,
      agent: {
        bindPrincipal: async (id) => {
          bindCalls.push(`agent:${id}`);
        },
      },
    });
    lease.hold('owner');
    await lease.bindAgent('owner');
    await expect(
      ai.executeBrowserWorkspace!('doc', 'owner', { action: 'list' }, 'op'),
    ).resolves.toEqual({ result: { views: [] } });
    expect(bindCalls).toEqual(['ai:owner', 'agent:owner']);
    expect(serverFetch).not.toHaveBeenCalled();
  } finally {
    serverFetch.mockRestore();
  }
});
