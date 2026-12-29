import { expect, it, vi } from 'vitest';
import type { LocalAgentHost } from '@/platform';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import { createLeasedLocalAgentHost } from '@/features/agent/local/leasedLocalAgentHost';

const unavailable = () =>
  Object.assign(new Error('LOCAL_AGENT_UNAVAILABLE'), { code: 'UNAVAILABLE' });

/** A helper that, like the real one, refuses everything while no principal is bound. */
function helper() {
  let principal: string | null = null;
  const sent: string[] = [];
  const guard = () => {
    if (!principal) throw unavailable();
  };
  const host = {
    bindPrincipal: vi.fn(async (id: string | null) => {
      principal = id;
    }),
    fetch: vi.fn(async (request: Request) => {
      sent.push(new URL(request.url).pathname.split('/').pop()!);
      guard();
      return Response.json({ ok: true });
    }),
    openDocument: vi.fn(async () => guard()),
    pushEditorUpdate: vi.fn(async () => guard()),
    syncDocument: vi.fn(async () => {
      guard();
      return new Uint8Array([0]);
    }),
    closeDocument: vi.fn(async () => {}),
    subscribeAgentUpdates: vi.fn(() => () => undefined),
    handleEditorRequests: vi.fn(
      (_handler: Parameters<LocalAgentHost['handleEditorRequests']>[0]) => () =>
        undefined,
    ),
  } satisfies LocalAgentHost;
  return {
    host,
    sent,
    /** The helper process died and was respawned without its binding. */
    restart: () => {
      principal = null;
    },
  };
}

function leased() {
  const h = helper();
  const lease = createHelperPrincipalLease({ agent: h.host });
  const { host } = createLeasedLocalAgentHost({
    host: h.host,
    lease,
    principalId: 'user',
    assertActive: () => {},
  });
  return { ...h, leased: host };
}

const rpc = (procedure: string) =>
  new Request(`http://local-agent/rpc/agent/${procedure}`, {
    method: 'POST',
    body: '{}',
  });

it('binds the principal before the first request', async () => {
  const { leased: host, host: raw } = leased();
  await expect(host.fetch(rpc('listSessions'))).resolves.toBeInstanceOf(
    Response,
  );
  expect(raw.bindPrincipal).toHaveBeenCalledWith('user');
});

it('after a helper restart, an UNAVAILABLE answer rebinds and replays a read once', async () => {
  const { leased: host, host: raw, restart, sent } = leased();
  await host.fetch(rpc('listSessions'));
  restart();
  await expect(host.fetch(rpc('listSessions'))).resolves.toBeInstanceOf(
    Response,
  );
  expect(raw.bindPrincipal).toHaveBeenCalledTimes(2);
  expect(sent).toEqual(['listSessions', 'listSessions', 'listSessions']);
});

it('rebinds but never replays a request that may have changed something', async () => {
  const { leased: host, host: raw, restart, sent } = leased();
  await host.fetch(rpc('listSessions'));
  restart();
  await expect(host.fetch(rpc('sendMessage'))).rejects.toMatchObject({
    code: 'UNAVAILABLE',
  });
  expect(sent.filter((procedure) => procedure === 'sendMessage')).toHaveLength(
    1,
  );
  // The binding was restored, so the user's next attempt goes through.
  expect(raw.bindPrincipal).toHaveBeenCalledTimes(2);
  await expect(host.fetch(rpc('sendMessage'))).resolves.toBeInstanceOf(
    Response,
  );
});

it('document operations are replayed after a rebind, being idempotent', async () => {
  const { leased: host, host: raw, restart } = leased();
  await host.openDocument('doc', new Uint8Array([1]));
  restart();
  await expect(host.syncDocument('doc', new Uint8Array([0]))).resolves.toEqual(
    new Uint8Array([0]),
  );
  await expect(
    host.pushEditorUpdate('doc', new Uint8Array([2])),
  ).resolves.toBeUndefined();
  expect(raw.syncDocument).toHaveBeenCalledTimes(2);
});

it('hands editor request handlers to the host without binding', () => {
  const { leased: host, host: raw } = leased();
  const handler = async () => {
    throw new Error('unused');
  };
  const stop = host.handleEditorRequests(handler);
  expect(raw.handleEditorRequests).toHaveBeenCalledWith(expect.any(Function));
  expect(raw.bindPrincipal).not.toHaveBeenCalled();
  expect(stop).toEqual(expect.any(Function));
});

it('preserves editor work observations through the leased host', async () => {
  const { leased: host, host: raw } = leased();
  let registered!: Parameters<LocalAgentHost['handleEditorRequests']>[0];
  raw.handleEditorRequests.mockImplementation((handler) => {
    registered = handler;
    return () => {};
  });
  host.handleEditorRequests(async (_request, _signal, observe) => {
    observe?.({ stage: 'snapshot', state: 'started', elapsedMs: 0 });
    return { op: 'hosted-snapshot', revision: 'r', head: null, document: null };
  });
  const observe = vi.fn();
  await registered(
    { op: 'hosted-snapshot', documentId: 'doc' },
    new AbortController().signal,
    observe,
  );
  expect(observe).toHaveBeenCalledWith({
    stage: 'snapshot',
    state: 'started',
    elapsedMs: 0,
  });
});

it('intercepts browser, project preview and image search requests and delegates geometry', async () => {
  const h = helper();
  let registered!: Parameters<LocalAgentHost['handleEditorRequests']>[0];
  h.host.handleEditorRequests.mockImplementation((handler) => {
    registered = handler;
    return () => {};
  });
  const browser = vi.fn(async () => ({
    op: 'browser' as const,
    execution: { result: { views: [] } },
  }));
  const projectPreview = vi.fn(async () => ({
    op: 'project-preview' as const,
    opened: true as const,
  }));
  const handler = vi.fn(async () => {
    throw new Error('geometry handler');
  });
  const imageSearch = vi.fn(async () => ({
    op: 'image-search' as const,
    images: [],
  }));
  const assertActive = vi.fn();
  const { host } = createLeasedLocalAgentHost({
    host: h.host,
    lease: createHelperPrincipalLease({ agent: h.host }),
    principalId: 'owner',
    assertActive,
    browser,
    projectPreview,
    imageSearch,
  });
  host.handleEditorRequests(handler);
  const signal = new AbortController().signal;
  const request = {
    op: 'browser' as const,
    documentId: 'doc',
    input: { action: 'list' as const },
    operationId: 'operation',
  };
  await registered(request, signal);
  expect(browser).toHaveBeenCalledWith(request, signal);
  const project = {
    id: 'p',
    name: 'Preview',
    directory: '/tmp/p',
    workspaceId: 'doc',
    status: 'ready' as const,
  };
  await registered(
    { op: 'project-preview', documentId: 'doc', project },
    signal,
  );
  expect(projectPreview).toHaveBeenCalledOnce();
  const imageRequest = {
    op: 'image-search' as const,
    documentId: 'doc',
    query: 'coffee',
  };
  await registered(imageRequest, signal);
  expect(imageSearch).toHaveBeenCalledWith(imageRequest, signal);
  await expect(
    registered(
      { op: 'geometry', documentId: 'doc', crystal: '', rootIds: [] },
      signal,
    ),
  ).rejects.toThrow('geometry handler');
  expect(handler).toHaveBeenCalledOnce();
  expect(assertActive).toHaveBeenCalledTimes(4);
});

it('rebinds and replays an unserved batch history read once after helper restart', async () => {
  const { leased: host, host: raw, restart, sent } = leased();
  await host.fetch(rpc('listSessions'));
  restart();
  await expect(host.fetch(rpc('eventsMany'))).resolves.toBeInstanceOf(Response);
  expect(raw.bindPrincipal).toHaveBeenCalledTimes(2);
  expect(sent).toEqual(['listSessions', 'eventsMany', 'eventsMany']);
});

it('does not await an unused bind on quit or start a document after that bind answers', async () => {
  const h = helper();
  const lease = createHelperPrincipalLease({ agent: h.host });
  const session = createLeasedLocalAgentHost({
    host: h.host,
    lease,
    principalId: 'old',
    assertActive() {},
  });
  let resume!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  h.host.bindPrincipal.mockImplementationOnce(async () => {
    entered();
    await new Promise<void>((resolve) => {
      resume = resolve;
    });
  });
  const owner = new AbortController();
  const replica = session.host.prepareReplica!(owner.signal);
  const request = replica
    .syncDocument('unused', new Uint8Array([0]))
    .catch((error: unknown) => error);
  await started;
  owner.abort();
  const done = vi.fn();
  const closing = session.release().then(done);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(done).toHaveBeenCalledOnce();
  const next = lease.hold('new');
  const bound = lease.bindAgent('new');
  resume();
  await Promise.all([closing, request, bound]);
  expect(h.host.syncDocument).not.toHaveBeenCalled();
  expect(h.host.bindPrincipal).toHaveBeenLastCalledWith('new');
  await next();
});

it('does not replay a refused speculative sync after its account has retired', async () => {
  const { leased: host, host: raw } = leased();
  let reject!: (e: Error) => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  raw.syncDocument.mockImplementationOnce(async () => {
    entered();
    return new Promise<never>((_, r) => {
      reject = r;
    });
  });
  const owner = new AbortController();
  const task = host.prepareReplica!(owner.signal).syncDocument(
    'test',
    new Uint8Array([0]),
  );
  await started;
  owner.abort();
  reject(unavailable());
  await expect(task).rejects.toMatchObject({ name: 'AbortError' });
  expect(raw.bindPrincipal).toHaveBeenCalledOnce();
  expect(raw.syncDocument).toHaveBeenCalledOnce();
});
