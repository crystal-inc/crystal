import { afterEach, expect, it, vi } from 'vitest';
import { createNativeRepositoryHost } from '../../src/host/repositoryHost';
import { createNativeLocalAiHost } from '../../src/host/localAiHost';

const account = { id: 17, login: 'designer' };
const tools = {
  git: { available: false, source: null },
  github: { available: false, source: null },
};
const project = {
  id: 'project',
  name: 'app',
  directory: '/projects/app',
  status: 'ready',
  workspaceId: 'workspace',
};
function harness(
  invoke = vi.fn(
    async (
      _command: string,
      _args?: Record<string, unknown>,
    ): Promise<unknown> => null,
  ),
) {
  const identity = new AbortController();
  const openAuthUrl = vi.fn(async () => {});
  const codeProject = vi.fn(async () => ({ project }));
  const host = createNativeRepositoryHost({
    invoke,
    channel: (onmessage) => ({ onmessage }),
    openAuthUrl,
    lifetime: () => identity.signal,
    codeProject,
  });
  return { host, invoke, identity, openAuthUrl, codeProject };
}
afterEach(() => vi.useRealTimers());

it('reports absent tools without installing or starting authorization', async () => {
  const fixture = harness(vi.fn(async () => tools));
  expect(await fixture.host.status(new AbortController().signal)).toEqual({
    tools,
    account: null,
  });
  expect(fixture.invoke.mock.calls).toEqual([['repository_tools_status']]);
});

it('reuses valid local login while browsing before Git is available', async () => {
  const fixture = harness(
    vi.fn(async (command) =>
      command === 'repository_tools_status'
        ? { ...tools, github: { available: true, source: 'system' } }
        : { status: 'connected', account },
    ),
  );
  expect(
    (await fixture.host.status(new AbortController().signal)).account,
  ).toEqual(account);
  expect(fixture.invoke.mock.calls.map(([command]) => command)).toEqual([
    'repository_tools_status',
    'local_repository_connection',
  ]);
});

it('shows validated device authorization before opening the system browser and polling', async () => {
  vi.useFakeTimers();
  const order: string[] = [];
  const fixture = harness(
    vi.fn(async (command, args) => {
      if (command === 'repository_tools_prepare') return;
      const request = args?.request as { action: string; operationId: string };
      if (request.action === 'start')
        return {
          status: 'pending',
          authorization: {
            id: request.operationId,
            userCode: 'ABCD-1234',
            verificationUri: 'https://github.com/login/device',
          },
        };
      if (request.action === 'poll') return { status: 'connected', account };
      return { status: 'cancelled' };
    }),
  );
  fixture.openAuthUrl.mockImplementation(async () => {
    order.push('browser');
  });
  const work = fixture.host.connect(
    {
      onProgress: vi.fn(),
      onAuthorization: (authorization) => {
        expect(authorization.userCode).toBe('ABCD-1234');
        order.push('code');
      },
    },
    new AbortController().signal,
  );
  await vi.advanceTimersByTimeAsync(1000);
  expect(await work).toEqual(account);
  expect(order).toEqual(['code', 'browser']);
  expect(
    fixture.invoke.mock.calls.filter(
      ([command]) => command === 'repository_tools_prepare',
    )[0]?.[1]?.tool,
  ).toBe('github');
});

it('refuses an invalid authorization URL without opening a browser or exposing output', async () => {
  const fixture = harness(
    vi.fn(async (command, args) =>
      command === 'repository_tools_prepare'
        ? undefined
        : {
            status: 'pending',
            authorization: {
              id: (args?.request as { operationId: string }).operationId,
              userCode: 'ABCD-1234',
              verificationUri: 'https://evil.example/login',
            },
          },
    ),
  );
  await expect(
    fixture.host.connect(
      { onProgress: vi.fn(), onAuthorization: vi.fn() },
      new AbortController().signal,
    ),
  ).rejects.toThrow('REPOSITORY_TOOL_FAILED');
  expect(fixture.openAuthUrl).not.toHaveBeenCalled();
});

it('cancels tool download on identity retirement and fences late success', async () => {
  let finish!: () => void;
  const fixture = harness(
    vi.fn(async (command) =>
      command === 'repository_tools_prepare'
        ? new Promise<void>((resolve) => {
            finish = resolve;
          })
        : undefined,
    ),
  );
  const work = fixture.host.connect(
    { onProgress: vi.fn(), onAuthorization: vi.fn() },
    new AbortController().signal,
  );
  const rejected = expect(work).rejects.toThrow('REPOSITORY_CANCELLED');
  fixture.identity.abort();
  finish();
  await rejected;
  expect(fixture.invoke.mock.calls.map(([command]) => command)).toEqual([
    'repository_tools_prepare',
    'repository_tools_cancel',
  ]);
  expect(fixture.openAuthUrl).not.toHaveBeenCalled();
});

it.each([undefined, true] as const)('generic URL clone prepares Git and forwards add mode %s', async (add) => {
  const fixture = harness();
  const source = { kind: 'url', url: 'git@gitlab.com:team/app.git' } as const;
  expect(
    await fixture.host.clone(
      'workspace',
      source,
      vi.fn(),
      new AbortController().signal,
      add,
    ),
  ).toEqual(project);
  expect(fixture.invoke).toHaveBeenCalledWith(
    'repository_tools_prepare',
    expect.objectContaining({ tool: 'git' }),
  );
  expect(fixture.codeProject).toHaveBeenCalledWith(
    'workspace',
    { action: 'clone_source', source, ...(add && { add }) },
    expect.any(String),
    expect.any(AbortSignal),
  );
  expect(fixture.openAuthUrl).not.toHaveBeenCalled();
});

it('native LocalAiHost cancels clone_source on account replacement and rejects late attachment', async () => {
  let finish!: (value: unknown) => void;
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (
        command === 'local_code_project' &&
        (args?.input as { action: string }).action === 'clone_source'
      )
        return new Promise((resolve) => {
          finish = resolve;
        });
      return null;
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await host.bindPrincipal('first');
  const work = host.codeProject!(
    'workspace',
    {
      action: 'clone_source',
      source: { kind: 'url', url: 'https://gitlab.com/team/app.git' },
    },
    'operation',
  );
  const rejected = expect(work).rejects.toThrow();
  await host.bindPrincipal('second');
  finish({ project });
  await rejected;
  expect(invoke).toHaveBeenCalledWith(
    'local_code_project',
    expect.objectContaining({
      input: { action: 'cancel_operation', operationId: 'operation' },
    }),
  );
});
