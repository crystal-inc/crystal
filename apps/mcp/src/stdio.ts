import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { dirname, isAbsolute } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  ErrorCode,
  McpError,
  PingRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { CALL_TIMEOUT_MESSAGE, WORKER_CALL_MS } from './callBudget.js';
import { createMcpServer, type DesignMcpRuntime } from './registerServer.js';
import { acquireLocalRelay } from './localRelayConnection.js';
import {
  catalogWithoutEditor,
  readLocalConfiguration,
  writeCatalog,
} from './localConfiguration.js';
import {
  McpToolError,
  parseHostResult,
} from '@repo/api-contracts/mcp-host/relay';
import { authenticateRelay, probeRelay } from './relayAuthentication.js';
import { readLocalClientCredential } from './clientConfiguration.js';
import {
  parseUpstreamSession,
  STDIO_WORKER_PROTOCOL,
  type UpstreamSession,
} from './stdioWorkerProtocol.js';
import {
  openUpstreamConnection,
  snapshotUpstream,
  upstreamSessionAlive,
  type UpstreamConnection,
} from './upstreamMcpConnection.js';

const RELAY_FULL_MESSAGE =
  'The Crystal MCP relay already serves its limit of 64 agent sessions. Close agent sessions you no longer use, then retry.';
/** The relay refused a new session because every slot is taken. */
function relayFull(error: unknown) {
  return error instanceof StreamableHTTPError && error.code === 503;
}

async function openApplication(path: string): Promise<void> {
  if (
    !isAbsolute(path) ||
    (process.platform === 'win32' && !/\.exe$/i.test(path))
  )
    throw new Error('MCP_APPLICATION_OPEN_FAILED');
  const bundle = process.platform === 'darwin' && path.endsWith('.app');
  if (bundle) {
    const status = await new Promise<string>((resolve, reject) => {
      execFile(
        '/usr/bin/osascript',
        [
          '-l',
          'JavaScript',
          '-e',
          `
ObjC.import('AppKit');
function run(paths) {
  const target = ObjC.unwrap($.NSURL.fileURLWithPath(paths[0]).URLByResolvingSymlinksInPath.path);
  const applications = $.NSWorkspace.sharedWorkspace.runningApplications;
  for (let i = 0; i < applications.count; i++) {
    const url = applications.objectAtIndex(i).bundleURL;
    if (!url.isNil() && ObjC.unwrap(url.URLByResolvingSymlinksInPath.path) === target) return 'running';
  }
  return 'closed';
}`,
          path,
        ],
        (error, stdout) =>
          error
            ? reject(new Error('MCP_APPLICATION_OPEN_FAILED'))
            : resolve(stdout.trim()),
      );
    });
    // A missing editor connection does not mean its application is closed.
    if (status === 'running') return;
    if (status !== 'closed') throw new Error('MCP_APPLICATION_OPEN_FAILED');
  }
  return new Promise((resolve, reject) => {
    const child = bundle
      ? spawn('/usr/bin/open', ['-a', path], { stdio: 'ignore' })
      : spawn(path, [], { stdio: 'ignore', detached: true });
    child.once('error', () => reject(new Error('MCP_APPLICATION_OPEN_FAILED')));
    if (bundle)
      child.once('exit', (code) =>
        code === 0
          ? resolve()
          : reject(new Error('MCP_APPLICATION_OPEN_FAILED')),
      );
    else {
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    }
  });
}

export async function startStdio(
  connectionPath: string,
  options?: { worker: true; standby: boolean },
): Promise<void> {
  const directory = dirname(connectionPath);
  const saveCatalog = (
    catalog: Awaited<ReturnType<DesignMcpRuntime['describe']>>,
  ) => writeCatalog(directory, catalog);
  type Relay = Awaited<ReturnType<typeof acquireLocalRelay>>;
  // A candidate can complete the worker handshake without publishing a relay
  // or touching the active editor. Its first forwarded request connects it.
  let relay: Relay | undefined = options?.standby
    ? undefined
    : await acquireLocalRelay(connectionPath, saveCatalog);
  const ownedRelays = new Map<string, Relay>();
  /**
   * A relay this session started that gave its address back to the desktop is no longer ours:
   * the next request rediscovers (under the installation lock) and borrows the desktop's.
   */
  function own(owned: Relay) {
    ownedRelays.set(owned.origin, owned);
    void owned.yielded?.then(() => {
      if (ownedRelays.get(owned.origin)?.close === owned.close)
        ownedRelays.delete(owned.origin);
      if (relay?.owned && relay.close === owned.close)
        relay = { ...relay, owned: false, close: async () => {} };
    });
  }
  if (relay?.owned) own(relay);
  const lifetime = new AbortController();
  // One live connection and one in-flight initialization belong to this stdio
  // session. They are released when stdin closes; no shared client state.
  let connected: UpstreamConnection | undefined;
  let opening: Promise<UpstreamConnection> | undefined;
  let discovering: Promise<void> | undefined;
  async function discoverRelay() {
    if (!discovering) {
      discovering = (async () => {
        const previous = relay;
        let next: Relay;
        if (connected?.preserveBinding) return;
        if (previous?.owned) {
          // Keep a working upstream (and its in-flight calls) attached. A
          // failed call clears it; the next request can rediscover safely.
          if (connected || opening) return;
          const configured = await readLocalConfiguration(connectionPath);
          if (isDeepStrictEqual(configured, previous.config)) return;
          // Discovery of a replacement is reuse-only. A failed challenge must
          // never publish a new empty relay over the desktop's discovery.
          if (
            !(await authenticateRelay(
              configured,
              previous.credential,
              configured.origin,
            ))
          )
            return;
          next = {
            ...previous,
            origin: configured.origin,
            config: configured,
            owned: false,
            close: async () => {},
          };
        } else {
          next = await acquireLocalRelay(connectionPath, saveCatalog);
        }
        const changed =
          next.origin !== previous?.origin ||
          next.credential !== previous?.credential;
        if (changed) {
          const current = connected;
          connected = undefined;
          if (current) await terminate(current);
        }
        // A previously owned listener may be rediscovered after visiting a
        // native relay. Restore its ownership as well as its close handle.
        const owner = ownedRelays.get(next.origin);
        relay =
          owner?.credential === next.credential
            ? { ...next, owned: true, close: owner.close }
            : next;
        if (relay.owned && ownedRelays.get(relay.origin) !== owner) own(relay);
        // Borrowers may still be using any relay this session started. Keep
        // those listeners alive until their owning stdio lifetime ends.
      })().finally(() => {
        discovering = undefined;
      });
    }
    return discovering;
  }
  async function checkConnected(signal: AbortSignal) {
    const current = connected;
    if (!current) return undefined;
    const alive = current.preserveBinding
      ? await upstreamSessionAlive(current, signal)
      : await current.client.ping({ signal, timeout: 1500 }).then(
          () => true,
          () => false,
        );
    signal.throwIfAborted();
    if (alive) {
      if (connected === current) return current;
    } else {
      if (connected === current) connected = undefined;
      await current.client.close();
    }
    return undefined;
  }
  async function connect(signal: AbortSignal, resume?: UpstreamSession) {
    const existing = await checkConnected(signal);
    if (existing) return existing;
    if (opening) return opening;
    const selected = relay;
    if (!selected) throw new Error('MCP_RELAY_UNAVAILABLE');
    opening = openUpstreamConnection(selected, signal, resume).then(
      (current) => {
        current.client.onclose = () => {
          if (connected === current) connected = undefined;
        };
        connected = current;
        return current;
      },
    );
    try {
      return await opening;
    } finally {
      opening = undefined;
    }
  }
  async function closeAfterRequestFailure(
    current: UpstreamConnection | undefined,
  ) {
    // The inherited relay session also holds the account and document binding.
    // A rejected tool or catalog request is not proof the session ended.
    // A later ping will reconnect if the relay itself is no longer reachable.
    if (!current || current.preserveBinding) return;
    if (connected === current) connected = undefined;
    // Terminate rather than drop: a dropped session holds a relay slot.
    await terminate(current);
  }
  /** End a session this process opened, so the relay frees its slot now. */
  async function terminate(current: UpstreamConnection) {
    if (!current.borrowedSession)
      await current.transport.terminateSession().catch(() => undefined);
    await current.client.close();
  }
  async function ready(signal: AbortSignal) {
    try {
      await discoverRelay();
      return await connect(signal);
    } catch (error) {
      signal.throwIfAborted();
      if (relayFull(error)) throw new McpToolError(RELAY_FULL_MESSAGE);
    }
    // Give an already open web tab time to reconnect before opening the app.
    const deadline = Date.now() + 30_000;
    const reconnectUntil = Date.now() + 5500;
    let launched = false;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (!launched && Date.now() >= reconnectUntil) {
        const applicationPath = relay?.config.applicationPath;
        if (!applicationPath)
          throw new Error('Open Crystal and sign in, then retry.');
        launched = true;
        await openApplication(applicationPath);
      }
      await delay(250, undefined, { signal });
      try {
        await discoverRelay();
        return await connect(signal);
      } catch (error) {
        signal.throwIfAborted();
        if (relayFull(error)) throw new McpToolError(RELAY_FULL_MESSAGE);
      }
    }
    throw new Error(await notReady(signal));
  }
  /** Why a call found no Crystal: nothing listens for it, or nothing signed in is connected. */
  async function notReady(signal: AbortSignal) {
    const current = relay;
    const reachable =
      current &&
      typeof (await probeRelay(
        current.config,
        current.credential,
        current.origin,
        signal,
      )) === 'object';
    signal.throwIfAborted();
    return reachable
      ? `Crystal's MCP relay is running at ${current.origin}, but no signed-in Crystal is connected to it. Open Crystal and sign in, then retry.`
      : `No Crystal MCP relay is reachable${current ? ` at ${current.origin}` : ''}. Open Crystal, then retry.`;
  }
  const runtime: DesignMcpRuntime = {
    async readResource(uri, context) {
      const signal = AbortSignal.any([lifetime.signal, context.signal]);
      signal.throwIfAborted();
      // Resource identity belongs to the existing upstream MCP session. Never
      // rediscover or reconnect to read a resource from a terminated session.
      const current = connected;
      if (!current) throw new McpToolError('Image resource is unavailable.');
      return current.client.readResource({ uri }, { signal });
    },
    async describe(context) {
      const signal = AbortSignal.any([lifetime.signal, context.signal]);
      try {
        await discoverRelay();
        const { client, instructions } = await connect(signal);
        const listed = await client.listTools(undefined, { signal });
        const catalog = {
          tools: listed.tools,
          instructions,
        };
        await saveCatalog(catalog);
        return catalog;
      } catch {
        signal.throwIfAborted();
        await closeAfterRequestFailure(connected);
        // Discovery never opens the application. Every agent session lists
        // tools as it starts, so launching here reopened Crystal once per
        // session, whether or not anyone meant to use it. Only a tool call
        // (someone asking Crystal to do something) opens it (`ready`).
        return catalogWithoutEditor(directory);
      }
    },
    async call(name, input, context) {
      const signal = AbortSignal.any([lifetime.signal, context.signal]);
      const current = await ready(signal);
      try {
        // Execute once: transport failure can leave a write applied remotely.
        return parseHostResult(
          await current.client.callTool({ name, arguments: input }, undefined, {
            signal,
            timeout: WORKER_CALL_MS,
          }),
        );
      } catch (error) {
        await closeAfterRequestFailure(current);
        if (
          error instanceof McpError &&
          error.code === ErrorCode.RequestTimeout
        )
          throw new McpToolError(CALL_TIMEOUT_MESSAGE);
        throw error;
      }
    },
  };
  const connectionId = randomUUID();
  const initial = options?.standby
    ? await catalogWithoutEditor(directory)
    : await runtime.describe({ connectionId, signal: lifetime.signal });
  const server = await createMcpServer(
    runtime,
    connectionId,
    lifetime.signal,
    initial,
    { localAssets: 'client-roots' },
  );
  if (options?.worker) {
    server.setRequestHandler(PingRequestSchema, async (request, { signal }) => {
      const requestSignal = AbortSignal.any([lifetime.signal, signal]);
      const incoming = request.params?._meta?.crystalResume;
      if (incoming !== undefined) {
        if (!options.standby || relay || connected || opening)
          throw new Error('MCP_WORKER_ALREADY_CONNECTED');
        const resume = parseUpstreamSession(incoming);
        const config = await readLocalConfiguration(connectionPath);
        relay = {
          origin: resume.origin,
          config: { ...config, origin: resume.origin },
          credential: await readLocalClientCredential(directory),
          owned: false,
          close: async () => {},
        };
        await connect(requestSignal, resume);
      }
      await discovering;
      // An app restart can invalidate the session while the client is idle.
      // Report definite loss without changing the incumbent before promotion.
      const current = connected;
      let ended = false;
      if (current && request.params?._meta?.crystalInspect === true) {
        // Even if the update is deferred, a queued call must keep this binding
        // until the original relay session is definitively gone.
        current.preserveBinding = true;
        ended = !(await upstreamSessionAlive(current, requestSignal));
      }
      const upstream = ended ? undefined : snapshotUpstream(current);
      return {
        _meta: {
          crystalStdioWorker: STDIO_WORKER_PROTOCOL,
          ownsRelay: ownedRelays.size > 0,
          ownsUpstream: Boolean(upstream && !connected?.borrowedSession),
          ...(upstream && { upstream }),
        },
      };
    });
  }
  const transport = new StdioServerTransport();
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    lifetime.abort();
    await discovering?.catch(() => undefined);
    await opening?.catch(() => undefined);
    const current = connected;
    connected = undefined;
    if (current) {
      if (!current.borrowedSession)
        await current.transport.terminateSession().catch(() => undefined);
      await current.client.close();
    }
    await server.close();
    await Promise.allSettled(
      [...ownedRelays.values()].map((owned) => owned.close()),
    );
    // The session is over; nothing else may keep this helper (and any relay
    // it owned) alive behind a client that still holds the pipe open.
    process.exit(0);
  }
  server.onclose = () => {
    void close();
  };
  process.once('SIGTERM', () => {
    void close();
  });
  process.once('SIGINT', () => {
    void close();
  });
  process.stdin.once('end', () => {
    void close();
  });
  await server.connect(transport);
}
