import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { readCanonicalWorkspace } from '../../../harness/teams/catalog.ts';

const snapshot = new Uint8Array([1, 2, 3, 4]);
const digest = `sha256:${createHash('sha256').update(snapshot).digest('hex')}`;
const stateHash = `sha256:${'a'.repeat(64)}`;
const identity = {
  documentId: 'fixture-doc',
  generation: 1,
  currentServerSeq: 2,
  stateHash,
};

function observerFixture(
  options: {
    kind?: 'accepted' | 'needsFullSnapshot' | 'snapshotPointer';
    advertisedDigest?: string;
    proof?:
      | 'valid'
      | 'corrupt'
      | 'same-length-corrupt'
      | 'wrong-etag'
      | 'hidden-etag'
      | 'head-moved'
      | 'unauthorized';
    linkId?: string;
  } = {},
) {
  const kind = options.kind ?? 'accepted';
  let proofReads = 0;
  const frame = {
    ...identity,
    kind,
    ...(options.advertisedDigest === undefined
      ? {}
      : { snapshotUpdateDigest: options.advertisedDigest }),
    sync: Buffer.from(snapshot).toString('base64'),
    snapshot: Buffer.from(snapshot).toString('base64'),
    url: `/rpc/documents/fixture-doc/snapshot?generation=1&serverSeq=2&digest=${encodeURIComponent(digest)}`,
  };
  class Socket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    constructor() {
      queueMicrotask(() => this.onopen?.());
    }
    send(message: string) {
      assert.equal(JSON.parse(message).stateVector, 'AA==');
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(frame) }));
    }
    close() {}
  }
  const fetch = async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const json = (value: unknown) =>
      new Response(JSON.stringify(value), {
        headers: { 'Content-Type': 'application/json' },
      });
    if (url.pathname === '/auth/session')
      return json({
        principal: { userId: 'fixture-user', sessionId: 'fixture-session' },
        csrfToken: 'fixture-csrf',
      });
    if (url.pathname.endsWith('/probe'))
      return json({ status: 'existing', generation: 1 });
    if (url.pathname.endsWith('/updates'))
      return json({
        headSeq: 2,
        headStateHash: stateHash,
        items: [],
        hasMore: false,
      });
    assert.equal(url.pathname, '/rpc/documents/fixture-doc/snapshot');
    proofReads++;
    assert.equal(init?.credentials, 'include');
    assert.equal(
      (init?.headers as Record<string, string>)['x-crystal-csrf'],
      'fixture-csrf',
    );
    assert.equal(
      (init?.headers as Record<string, string>)['x-crystal-resource-link'],
      options.linkId,
    );
    assert.equal(url.searchParams.get('generation'), '1');
    assert.equal(url.searchParams.get('serverSeq'), '2');
    assert.equal(url.searchParams.get('digest'), digest);
    if (options.proof === 'head-moved')
      return new Response(null, { status: 409 });
    if (options.proof === 'unauthorized')
      return new Response(null, { status: 403 });
    const body =
      options.proof === 'corrupt'
        ? new Uint8Array([9, 8])
        : options.proof === 'same-length-corrupt'
          ? new Uint8Array([1, 2, 3, 5])
          : snapshot;
    return new Response(body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        ...(options.proof === 'hidden-etag'
          ? {}
          : {
              ETag: `"${options.proof === 'wrong-etag' ? 'sha256:wrong' : digest}"`,
            }),
      },
    });
  };
  const driver = {
    async execute(read: (...args: never[]) => unknown, ...args: unknown[]) {
      return runInNewContext(`(${read.toString()})(...args)`, {
        args,
        fetch,
        WebSocket: Socket,
        crypto: webcrypto,
        URL,
        URLSearchParams,
        AbortSignal,
        atob,
        btoa,
        setTimeout,
        clearTimeout,
        window: { addEventListener() {}, removeEventListener() {} },
        // The browser driver supplies this harmless transpiler name helper.
        __name: (value: unknown) => value,
      });
    },
  };
  return {
    read: () =>
      readCanonicalWorkspace(
        driver as unknown as WebdriverIO.Browser,
        'https://api.example.test',
        'fixture-doc',
        options.linkId,
      ),
    proofReads: () => proofReads,
  };
}

test('accepted hello without a snapshot digest is independently verified against the exact authenticated snapshot route', async () => {
  const fixture = observerFixture();
  const observed = await fixture.read();
  assert.equal(observed.snapshotSha256, digest);
  assert.equal(observed.byteLength, snapshot.byteLength);
  assert.equal(observed.headSeq, 2);
  assert.equal(fixture.proofReads(), 1);
});

for (const proof of ['corrupt', 'same-length-corrupt', 'wrong-etag'] as const) {
  test(`accepted snapshot proof rejects ${proof} without weakening the byte/digest check`, async () => {
    const fixture = observerFixture({ proof });
    await assert.rejects(fixture.read(), /snapshot.*(?:digest|bytes)/i);
    assert.equal(fixture.proofReads(), 1);
  });
}

test('accepted proof verifies exact bytes when CORS hides ETag and preserves link authorization', async () => {
  const fixture = observerFixture({
    proof: 'hidden-etag',
    linkId: 'fixture-link',
  });
  const observed = await fixture.read();
  assert.equal(observed.snapshotSha256, digest);
  assert.equal(fixture.proofReads(), 1);
});

test('accepted proof does not classify an authorization rejection as a moved head', async () => {
  await assert.rejects(
    observerFixture({ proof: 'unauthorized' }).read(),
    /snapshot HTTP 403/,
  );
});

test('a snapshot proof head change is classified as an advanced observation', async () => {
  await assert.rejects(
    observerFixture({ proof: 'head-moved' }).read(),
    /advanced during observation/,
  );
});

for (const kind of [
  'accepted',
  'needsFullSnapshot',
  'snapshotPointer',
] as const) {
  test(`${kind} accepts bytes matching its advertised snapshot digest`, async () => {
    const fixture = observerFixture({ kind, advertisedDigest: digest });
    const observed = await fixture.read();
    assert.equal(observed.snapshotSha256, digest);
    assert.equal(fixture.proofReads(), kind === 'snapshotPointer' ? 1 : 0);
  });

  test(`${kind} still rejects an incorrect advertised raw snapshot digest`, async () => {
    await assert.rejects(
      observerFixture({
        kind,
        advertisedDigest: `sha256:${'b'.repeat(64)}`,
      }).read(),
      /snapshot.*digest/i,
    );
  });
}

for (const kind of ['needsFullSnapshot', 'snapshotPointer'] as const) {
  test(`${kind} still requires its advertised snapshot digest`, async () => {
    await assert.rejects(observerFixture({ kind }).read(), /snapshot.*digest/i);
  });
}
