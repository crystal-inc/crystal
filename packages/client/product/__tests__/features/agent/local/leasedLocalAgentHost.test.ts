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
    handleEditorRequests: vi.fn(() => () => undefined),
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
  await expect(host.fetch(rpc('listSessions'))).resolves.toBeInstanceOf(Response);
  expect(raw.bindPrincipal).toHaveBeenCalledWith('user');
});

it('after a helper restart, an UNAVAILABLE answer rebinds and replays a read once', async () => {
  const { leased: host, host: raw, restart, sent } = leased();
  await host.fetch(rpc('listSessions'));
  restart();
  await expect(host.fetch(rpc('listSessions'))).resolves.toBeInstanceOf(Response);
  expect(raw.bindPrincipal).toHaveBeenCalledTimes(2);
  expect(sent).toEqual(['listSessions', 'listSessions', 'listSessions']);
});

it('rebinds but never replays a request that may have changed something', async () => {
  const { leased: host, host: raw, restart, sent } = leased();
  await host.fetch(rpc('listSessions'));
  restart();
  await expect(host.fetch(rpc('sendMessage'))).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  expect(sent.filter((procedure) => procedure === 'sendMessage')).toHaveLength(1);
  // The binding was restored, so the user's next attempt goes through.
  expect(raw.bindPrincipal).toHaveBeenCalledTimes(2);
  await expect(host.fetch(rpc('sendMessage'))).resolves.toBeInstanceOf(Response);
});

it('document operations are replayed after a rebind, being idempotent', async () => {
  const { leased: host, host: raw, restart } = leased();
  await host.openDocument('doc', new Uint8Array([1]));
  restart();
  await expect(host.syncDocument('doc', new Uint8Array([0]))).resolves.toEqual(new Uint8Array([0]));
  await expect(host.pushEditorUpdate('doc', new Uint8Array([2]))).resolves.toBeUndefined();
  expect(raw.syncDocument).toHaveBeenCalledTimes(2);
});

it('hands editor request handlers to the host without binding', () => {
  const { leased: host, host: raw } = leased();
  const handler = async () => {
    throw new Error('unused');
  };
  const stop = host.handleEditorRequests(handler);
  expect(raw.handleEditorRequests).toHaveBeenCalledWith(handler);
  expect(raw.bindPrincipal).not.toHaveBeenCalled();
  expect(stop).toEqual(expect.any(Function));
});
