import { expect, it, vi } from 'vitest';
import type {
  CodeProject,
  CodeProjectInput,
  CodeProjectLocalInput,
  CodeProjectResult,
  LocalAiAssignment,
} from '@repo/api-contracts';
import { createNativeLocalAiHost } from '../../src/host/localAiHost';

const project: CodeProject = {
  id: 'project',
  name: 'My app',
  directory: '/projects/my-app',
  status: 'ready',
  workspaceId: 'workspace',
};
const assignment: LocalAiAssignment = {
  fence: {
    assignmentId: 'assignment',
    connectionId: 'connection',
    generation: 1,
  },
  principalId: 'user-1',
  deviceId: 'device',
  offeringId: 'offering',
  command: {
    kind: 'project.execute',
    workspaceId: 'workspace',
    operationId: 'operation',
    input: { action: 'open_preview', projectId: 'project' },
  },
};
function publish(
  args: Record<string, unknown> | undefined,
  result: CodeProjectResult = { project },
  fence = assignment.fence,
) {
  const receiver = args?.channel as { onmessage(value: unknown): void };
  for (const [sequence, event] of [
    [1, { kind: 'project-result', result }],
    [2, { kind: 'completed', outcome: 'completed' }],
  ] as const)
    receiver.onmessage({
      version: 1,
      requestId: args?.requestId,
      sequence,
      payload: { kind: 'publication', publication: { fence, sequence, event } },
    });
}
async function drain(
  host: ReturnType<typeof createNativeLocalAiHost>,
  value = assignment,
) {
  const events = [];
  for await (const event of host.execute(value, new AbortController().signal))
    events.push(event);
  return events;
}

it('opens a direct MCP preview only after a parsed project result and preserves the result', async () => {
  let finish!: (result: unknown) => void;
  const host = createNativeLocalAiHost(
    async (command) =>
      command === 'local_code_project'
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : null,
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const open = vi.fn();
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  try {
    const work = host.codeProject!(
      'workspace',
      { action: 'open_preview', projectId: 'project' },
      'operation',
    );
    expect(open).not.toHaveBeenCalled();
    finish({ project });
    expect(await work).toEqual({ project });
    expect(open).toHaveBeenCalledExactlyOnceWith(
      project,
      expect.any(AbortSignal),
    );
    expect(open.mock.calls[0]![1].aborted).toBe(false);
  } finally {
    unregister();
  }
});

it('opens an in-app preview after verified publication and before yielding the original receipt', async () => {
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command === 'local_ai_execute') publish(args);
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const open = vi.fn();
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  try {
    const iterator = host
      .execute(assignment, new AbortController().signal)
      [Symbol.asyncIterator]();
    expect((await iterator.next()).value).toEqual({
      fence: assignment.fence,
      sequence: 1,
      event: { kind: 'project-result', result: { project } },
    });
    expect(open).toHaveBeenCalledExactlyOnceWith(
      project,
      expect.any(AbortSignal),
    );
    expect((await iterator.next()).value?.event.kind).toBe('completed');
    expect((await iterator.next()).done).toBe(true);
    expect(open).toHaveBeenCalledOnce();
  } finally {
    unregister();
  }
});

it.each<CodeProjectLocalInput>([
  { action: 'get', projectId: 'project' },
  {
    action: 'set_preview_command',
    projectId: 'project',
    preview: { command: 'npm run dev' },
  },
  { action: 'start_preview', projectId: 'project' },
  { action: 'preview_status', projectId: 'project' },
  { action: 'stop_preview', projectId: 'project' },
])('does not open a tab for direct $action results', async (input) => {
  const host = createNativeLocalAiHost(
    async (command) => (command === 'local_code_project' ? { project } : null),
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const open = vi.fn();
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  try {
    await host.codeProject!('workspace', input, 'operation');
    expect(open).not.toHaveBeenCalled();
  } finally {
    unregister();
  }
});

it.each<CodeProjectInput>([
  { action: 'get', projectId: 'project' },
  {
    action: 'set_preview_command',
    projectId: 'project',
    preview: { command: 'npm run dev' },
  },
])('does not open a tab for an in-app $action publication', async (input) => {
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command === 'local_ai_execute') publish(args);
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const open = vi.fn();
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  try {
    expect(
      await drain(host, {
        ...assignment,
        command: {
          kind: 'project.execute',
          workspaceId: 'workspace',
          operationId: 'operation',
          input,
        },
      }),
    ).toHaveLength(2);
    expect(open).not.toHaveBeenCalled();
  } finally {
    unregister();
  }
});

it.each(['principal', 'fence', 'workspace', 'project', 'list'] as const)(
  'does not open an in-app preview for a mismatched %s',
  async (mismatch) => {
    const result =
      mismatch === 'list'
        ? { projects: [] }
        : {
            project: {
              ...project,
              workspaceId:
                mismatch === 'workspace' ? 'another' : project.workspaceId,
              id: mismatch === 'project' ? 'another' : project.id,
            },
          };
    const host = createNativeLocalAiHost(
      async (command, args) => {
        if (command === 'local_ai_execute')
          publish(
            args,
            result,
            mismatch === 'fence'
              ? { ...assignment.fence, generation: 2 }
              : assignment.fence,
          );
        return null;
      },
      (onmessage) => ({ onmessage }),
    );
    await host.bindPrincipal(mismatch === 'principal' ? 'user-2' : 'user-1');
    const open = vi.fn();
    const unregister = host.registerCodeProjectWorkspace!(
      'workspace',
      'user-1',
      open,
    );
    try {
      if (mismatch === 'fence')
        await expect(drain(host)).rejects.toThrow('INVALID_PUBLICATION');
      else
        expect((await drain(host))[0]?.event).toEqual({
          kind: 'project-result',
          result,
        });
      expect(open).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  },
);

it.each(['account-switch', 'unregister', 'dispose', 'caller-abort'] as const)(
  'retires a pending direct preview on %s',
  async (retirement) => {
    let finish!: (value: unknown) => void;
    const host = createNativeLocalAiHost(
      async (command) =>
        command === 'local_code_project'
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : null,
      (onmessage) => ({ onmessage }),
    );
    await host.bindPrincipal('user-1');
    const open = vi.fn();
    const unregister = host.registerCodeProjectWorkspace!(
      'workspace',
      'user-1',
      open,
    );
    const caller = new AbortController();
    const work = host.codeProject!(
      'workspace',
      { action: 'open_preview', projectId: 'project' },
      'operation',
      caller.signal,
    );
    const rejected = expect(work).rejects.toThrow();
    if (retirement === 'account-switch') await host.bindPrincipal('user-2');
    else if (retirement === 'unregister') unregister();
    else if (retirement === 'dispose') await host.dispose();
    else caller.abort();
    finish({ project });
    await rejected;
    expect(open).not.toHaveBeenCalled();
    unregister();
  },
);

it('aborts delivered opener signals, forbids duplicate owners and detaches the old account', async () => {
  const host = createNativeLocalAiHost(
    async (command) => (command === 'local_code_project' ? { project } : null),
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const open = vi.fn();
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  expect(() =>
    host.registerCodeProjectWorkspace!('workspace', 'user-1', open),
  ).toThrow('ALREADY_REGISTERED');
  await host.codeProject!(
    'workspace',
    { action: 'open_preview', projectId: 'project' },
    'operation',
  );
  const signal: AbortSignal = open.mock.calls[0]![1];
  expect(signal.aborted).toBe(false);
  await host.bindPrincipal('user-2');
  expect(signal.aborted).toBe(true);
  await expect(
    host.codeProject!(
      'workspace',
      { action: 'open_preview', projectId: 'project' },
      'other-operation',
    ),
  ).rejects.toThrow();
  expect(open).toHaveBeenCalledOnce();
  unregister();
});

it.each(['unregister', 'account-switch', 'reconnect'] as const)(
  'never opens a queued in-app result after %s',
  async (retirement) => {
    let args: Record<string, unknown> | undefined;
    const host = createNativeLocalAiHost(
      async (command, value) => {
        if (command === 'local_ai_execute') args = value;
        return null;
      },
      (onmessage) => ({ onmessage }),
    );
    await host.bindPrincipal('user-1');
    const open = vi.fn();
    const unregister = host.registerCodeProjectWorkspace!(
      'workspace',
      'user-1',
      open,
    );
    const work = drain(host);
    await vi.waitFor(() => expect(args).toBeDefined());
    if (retirement === 'unregister') unregister();
    else if (retirement === 'account-switch')
      await host.bindPrincipal('user-2');
    else {
      await host.bindPrincipal(null);
      await host.bindPrincipal('user-1');
    }
    publish(args);
    expect((await work).map((publication) => publication.event.kind)).toEqual([
      'project-result',
      'completed',
    ]);
    expect(open).not.toHaveBeenCalled();
    unregister();
  },
);

it('keeps same-owner workspace registrations available to a fresh reconnect', async () => {
  const host = createNativeLocalAiHost(
    async (command) => (command === 'local_code_project' ? { project } : null),
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const open = vi.fn();
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  try {
    await host.bindPrincipal(null);
    await expect(
      host.codeProject!(
        'workspace',
        { action: 'open_preview', projectId: 'project' },
        'detached',
      ),
    ).rejects.toThrow();
    await host.bindPrincipal('user-1');
    await host.codeProject!(
      'workspace',
      { action: 'open_preview', projectId: 'project' },
      'new-connection',
    );
    expect(open).toHaveBeenCalledOnce();
  } finally {
    unregister();
  }
});

it('preserves durable project publications when the local UI opener rejects', async () => {
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command === 'local_ai_execute') publish(args);
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const open = vi.fn(async () => {
    throw new Error('workspace navigation changed');
  });
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  try {
    const events = await drain(host);
    expect(events).toEqual([
      {
        fence: assignment.fence,
        sequence: 1,
        event: { kind: 'project-result', result: { project } },
      },
      {
        fence: assignment.fence,
        sequence: 2,
        event: { kind: 'completed', outcome: 'completed' },
      },
    ]);
    expect(open).toHaveBeenCalledOnce();
  } finally {
    unregister();
  }
});

it('does not reopen a preview when its durable project result was already acknowledged', async () => {
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command === 'local_ai_execute')
        (args?.channel as { onmessage(value: unknown): void }).onmessage({
          version: 1,
          requestId: args?.requestId,
          sequence: 2,
          payload: {
            kind: 'publication',
            publication: {
              fence: assignment.fence,
              sequence: 2,
              event: { kind: 'completed', outcome: 'completed' },
            },
          },
        });
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const open = vi.fn();
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  try {
    const events = await drain(host);
    expect(events.map((event) => event.sequence)).toEqual([2]);
    expect(open).not.toHaveBeenCalled();
  } finally {
    unregister();
  }
});

it('still honours caller cancellation during the local UI callback', async () => {
  const caller = new AbortController();
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command === 'local_ai_execute') publish(args);
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    () => caller.abort(new Error('caller retired')),
  );
  try {
    const iterator = host
      .execute(assignment, caller.signal)
      [Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toThrow('caller retired');
  } finally {
    unregister();
  }
});

it('passes reservation and release controls through without opening a tool preview', async () => {
  const leaseId = 'b4ab4df6-a567-4f38-a564-b1a889f6cda8';
  const invoke = vi.fn(
    async (command: string, args?: Record<string, unknown>) => {
      if (command !== 'local_code_project') return null;
      const input = args?.input as CodeProjectLocalInput;
      return input.action === 'reserve'
        ? { reservation: { project, leaseId } }
        : { released: true, retained: false };
    },
  );
  const host = createNativeLocalAiHost(invoke, (onmessage) => ({ onmessage }));
  await host.bindPrincipal('user-1');
  const open = vi.fn();
  const unregister = host.registerCodeProjectWorkspace!(
    'workspace',
    'user-1',
    open,
  );
  try {
    expect(
      await host.codeProject!(
        'workspace',
        { action: 'reserve', leaseId },
        'reserve',
      ),
    ).toEqual({ reservation: { project, leaseId } });
    expect(
      await host.codeProject!(
        'workspace',
        { action: 'release', leaseId, projectId: project.id },
        'release',
      ),
    ).toEqual({ released: true, retained: false });
    expect(open).not.toHaveBeenCalled();
  } finally {
    unregister();
  }
});

it.each(['signal', 'account'] as const)(
  'forwards %s cancellation independently while repository clone is pending',
  async (reason) => {
    let finish!: (result: unknown) => void;
    const calls: { input: unknown; operationId: unknown }[] = [];
    const host = createNativeLocalAiHost(
      async (command, args) => {
        if (command !== 'local_code_project') return null;
        calls.push({ input: args?.input, operationId: args?.operationId });
        if ((args?.input as { action: string }).action === 'cancel_operation')
          return { cancelled: true };
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
      (onmessage) => ({ onmessage }),
    );
    await host.bindPrincipal('user-1');
    const controller = new AbortController();
    const work = host.codeProject!(
      'workspace',
      {
        action: 'clone_repository',
        repository: {
          id: 123,
          owner: 'crystal-inc',
          name: 'private',
          defaultBranch: 'main',
        },
        accessToken: 'fixture-token',
      },
      'clone-operation',
      controller.signal,
    );
    const rejected = expect(work).rejects.toThrow();
    if (reason === 'signal') controller.abort();
    else await host.bindPrincipal('user-2');
    expect(calls[1]?.input).toEqual({
      action: 'cancel_operation',
      operationId: 'clone-operation',
    });
    expect(calls[1]?.operationId).not.toBe('clone-operation');
    finish({ project });
    await rejected;
  },
);

it('publishes account catalogue changes for project mutations, excluding reads and preview polling', async () => {
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command !== 'local_code_project') return null;
      const input = args?.input as CodeProjectLocalInput;
      if (input.action === 'list')
        return {
          projects: [
            {
              id: project.id,
              name: project.name,
              directory: project.directory,
              workspaceId: project.workspaceId,
            },
          ],
        };
      if (input.action === 'detach') return { projects: [] };
      if (input.action === 'release')
        return { released: true, retained: false };
      if (input.action === 'reserve')
        return { reservation: { project, leaseId: input.leaseId } };
      return { project };
    },
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const listener = vi.fn();
  const stop = host.onCodeProjectsChanged!(listener);
  for (const input of [
    { action: 'list', allWorkspaces: true },
    { action: 'get', projectId: project.id },
    { action: 'preview_status', projectId: project.id },
    { action: 'start_preview', projectId: project.id },
    { action: 'stop_preview', projectId: project.id },
  ] satisfies CodeProjectLocalInput[])
    await host.codeProject!('workspace', input, crypto.randomUUID());
  expect(listener).not.toHaveBeenCalled();
  for (const input of [
    { action: 'create', name: 'Created' },
    { action: 'attach', directory: project.directory },
    { action: 'connect_folder', directory: project.directory },
    { action: 'set_main', projectId: project.id },
    { action: 'refresh_repository', projectId: project.id },
    { action: 'detach', projectId: project.id },
    {
      action: 'clone_source',
      source: { kind: 'url', url: 'https://github.com/crystal-inc/app.git' },
    },
    { action: 'reserve', leaseId: crypto.randomUUID() },
    { action: 'release', leaseId: crypto.randomUUID(), projectId: project.id },
  ] satisfies CodeProjectLocalInput[])
    await host.codeProject!('workspace', input, crypto.randomUUID());
  expect(listener.mock.calls).toEqual(
    Array.from({ length: 9 }, () => ['user-1']),
  );
  stop();
  await host.codeProject!(
    'workspace',
    { action: 'attach', directory: project.directory },
    'after-unsubscribe',
  );
  expect(listener).toHaveBeenCalledTimes(9);
  host.onCodeProjectsChanged!(listener);
  await host.dispose();
  expect(() => host.onCodeProjectsChanged!(listener)).toThrow('DISPOSED');
});

it('invalidates metadata after an agent project mutation receipt, but not agent reads', async () => {
  const host = createNativeLocalAiHost(
    async (command, args) => {
      if (command === 'local_ai_execute') publish(args);
      return null;
    },
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const changed = vi.fn();
  host.onCodeProjectsChanged!(changed);
  for (const input of [
    { action: 'get', projectId: project.id },
    { action: 'refresh_repository', projectId: project.id },
  ] satisfies CodeProjectInput[]) {
    await drain(host, {
      ...assignment,
      command: {
        kind: 'project.execute',
        workspaceId: 'workspace',
        operationId: 'mutation',
        input,
      },
    });
  }
  expect(changed).toHaveBeenCalledExactlyOnceWith('user-1');
});

it.each(['account', 'dispose', 'failure'] as const)(
  'does not publish a late metadata mutation after %s',
  async (reason) => {
    let finish!: (result: unknown) => void;
    let fail!: (reason: unknown) => void;
    const host = createNativeLocalAiHost(
      async (command) =>
        command === 'local_code_project'
          ? new Promise((resolve, reject) => {
              finish = resolve;
              fail = reject;
            })
          : null,
      (onmessage) => ({ onmessage }),
    );
    await host.bindPrincipal('user-1');
    const changed = vi.fn();
    host.onCodeProjectsChanged!(changed);
    const controller = new AbortController();
    const work = host.codeProject!(
      'workspace',
      { action: 'attach', directory: project.directory },
      'mutation',
      controller.signal,
    );
    const rejected = expect(work).rejects.toThrow();
    if (reason === 'account') await host.bindPrincipal('user-2');
    if (reason === 'dispose') await host.dispose();
    if (reason === 'failure') fail(new Error('failed'));
    else finish({ project });
    await rejected;
    expect(changed).not.toHaveBeenCalled();
  },
);

it('invalidates a committed mutation even when its caller stopped waiting', async () => {
  let finish!: (result: unknown) => void;
  const host = createNativeLocalAiHost(
    async (command) =>
      command === 'local_code_project'
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : null,
    (onmessage) => ({ onmessage }),
  );
  await host.bindPrincipal('user-1');
  const changed = vi.fn();
  host.onCodeProjectsChanged!(changed);
  const controller = new AbortController();
  const work = host.codeProject!(
    'workspace',
    { action: 'attach', directory: project.directory },
    'mutation',
    controller.signal,
  );
  const rejected = expect(work).rejects.toThrow();
  controller.abort();
  finish({ project });
  await rejected;
  expect(changed).toHaveBeenCalledExactlyOnceWith('user-1');
});
