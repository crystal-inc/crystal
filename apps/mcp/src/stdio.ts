import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer, type DesignMcpRuntime } from './registerServer.js';
import { acquireLocalRelay } from './localRelayConnection.js';
import {
  readCatalog,
  readLocalConfiguration,
  writeCatalog,
} from './localConfiguration.js';
import {
  McpToolError,
  parseHostResult,
} from '@repo/api-contracts/mcp-host/relay';
import { authenticateRelay, createRelayFetch } from './relayAuthentication.js';

async function openApplication(path: string): Promise<void> {
  if (path.endsWith('.app')) {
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
    const child = path.endsWith('.app')
      ? spawn('/usr/bin/open', ['-a', path], { stdio: 'ignore' })
      : spawn(path, [], { stdio: 'ignore', detached: true });
    child.once('error', () => reject(new Error('MCP_APPLICATION_OPEN_FAILED')));
    if (path.endsWith('.app'))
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

export async function startStdio(connectionPath: string): Promise<void> {
  const directory = dirname(connectionPath);
  const saveCatalog = (
    catalog: Awaited<ReturnType<DesignMcpRuntime['describe']>>,
  ) => writeCatalog(directory, catalog);
  let relay = await acquireLocalRelay(connectionPath, saveCatalog);
  const ownedRelays = new Map<string, typeof relay>();
  if (relay.owned) ownedRelays.set(relay.origin, relay);
  const lifetime = new AbortController();
  // One live connection and one in-flight initialization belong to this stdio
  // session. They are released when stdin closes; no shared client state.
  let connected:
    | { client: Client; transport: StreamableHTTPClientTransport }
    | undefined;
  let opening: Promise<NonNullable<typeof connected>> | undefined;
  let discovering: Promise<void> | undefined;
  async function discoverRelay() {
    if (!discovering) {
      discovering = (async () => {
        const previous = relay;
        let next: typeof relay;
        if (previous.owned) {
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
          next.origin !== previous.origin ||
          next.credential !== previous.credential;
        if (changed) {
          const current = connected;
          connected = undefined;
          await current?.client.close();
        }
        // A previously owned listener may be rediscovered after visiting a
        // native relay. Restore its ownership as well as its close handle.
        const owner = ownedRelays.get(next.origin);
        relay =
          owner?.credential === next.credential
            ? { ...next, owned: true, close: owner.close }
            : next;
        if (relay.owned) ownedRelays.set(relay.origin, relay);
        // Borrowers may still be using any relay this session started. Keep
        // those listeners alive until their owning stdio lifetime ends.
      })().finally(() => {
        discovering = undefined;
      });
    }
    return discovering;
  }
  async function connect(signal: AbortSignal) {
    if (connected) {
      const current = connected;
      try {
        await current.client.ping({ signal, timeout: 1500 });
        signal.throwIfAborted();
        if (connected === current) return current;
      } catch {
        signal.throwIfAborted();
        if (connected === current) connected = undefined;
        await current.client.close();
      }
    }
    if (opening) return opening;
    opening = (async () => {
      const client = new Client({
        name: 'Crystal local bridge',
        version: '0.1.0',
      });
      const transport = new StreamableHTTPClientTransport(
        new URL(relay.origin + '/mcp'),
        {
          fetch: createRelayFetch(relay.config, relay.credential, relay.origin),
        },
      );
      client.onclose = () => {
        if (connected?.client === client) connected = undefined;
      };
      try {
        await client.connect(transport, { signal, timeout: 60_000 });
        signal.throwIfAborted();
        const current = { client, transport };
        connected = current;
        return current;
      } catch (error) {
        await client.close();
        throw error;
      }
    })();
    try {
      return await opening;
    } finally {
      opening = undefined;
    }
  }
  async function ready(signal: AbortSignal) {
    try {
      await discoverRelay();
      return await connect(signal);
    } catch {
      signal.throwIfAborted();
    }
    // Give an already open web tab time to reconnect before opening the app.
    const deadline = Date.now() + 30_000;
    const reconnectUntil = Date.now() + 5500;
    let launched = false;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (!launched && Date.now() >= reconnectUntil) {
        if (!relay.config.applicationPath)
          throw new Error('Open Crystal and a workspace, then retry.');
        launched = true;
        await openApplication(relay.config.applicationPath);
      }
      await delay(250, undefined, { signal });
      try {
        await discoverRelay();
        return await connect(signal);
      } catch {
        signal.throwIfAborted();
      }
    }
    throw new Error(
      'Crystal is not ready. Open a workspace in the configured application, then retry.',
    );
  }
  /** What discovery answers before an editor has ever described its tools. */
  const EDITOR_CLOSED_CATALOG = {
    tools: [],
    instructions:
      'Crystal is not open. Open Crystal and a workspace, then reload this MCP server to see its tools.',
  };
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
        const { client } = await connect(signal);
        const listed = await client.listTools(undefined, { signal });
        const catalog = {
          tools: listed.tools,
          instructions: client.getInstructions() ?? '',
        };
        await saveCatalog(catalog);
        return catalog;
      } catch {
        signal.throwIfAborted();
        const current = connected;
        connected = undefined;
        await current?.client.close();
        // Discovery never opens the application. Every agent session lists
        // tools as it starts, so launching here reopened Crystal once per
        // session, whether or not anyone meant to use it. Only a tool call
        // — someone asking Crystal to do something — opens it (`ready`).
        return (await readCatalog(directory)) ?? EDITOR_CLOSED_CATALOG;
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
          }),
        );
      } catch (error) {
        if (connected === current) connected = undefined;
        await current.client.close();
        throw error;
      }
    },
  };
  const connectionId = randomUUID();
  const initial = await runtime.describe({
    connectionId,
    signal: lifetime.signal,
  });
  const server = await createMcpServer(
    runtime,
    connectionId,
    lifetime.signal,
    initial,
  );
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
