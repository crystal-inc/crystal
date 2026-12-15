import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  EmptyResultSchema,
  ErrorCode,
  McpError,
} from '@modelcontextprotocol/sdk/types.js';
import {
  McpToolError,
  parseHostResult,
} from '@repo/api-contracts/mcp-host/relay';
import { BRIDGE_CALL_MS, CALL_TIMEOUT_MESSAGE } from './callBudget.js';
import { installedWorker } from './installedWorker.js';
import { createMcpServer, type DesignMcpRuntime } from './registerServer.js';
import {
  parseUpstreamSession,
  STDIO_WORKER_PROTOCOL,
  type UpstreamSession,
} from './stdioWorkerProtocol.js';

const UPDATE_CHECK_MS = 1000;
const WORKER_START_MS = 8000;
// Initial discovery can wait for both the installation lock and an editor.
const INITIAL_WORKER_START_MS = 100_000;
const FAILED_UPDATE_RETRY_MS = 30_000;

type Worker = {
  client: Client;
  revision: string;
  alive: boolean;
  active: number;
};

async function workerStatus(
  client: Client,
  signal: AbortSignal,
  options?: { resume?: UpstreamSession; inspect?: true },
) {
  const meta = {
    ...(options?.resume && { crystalResume: options.resume }),
    ...(options?.inspect && { crystalInspect: true }),
  };
  const { _meta } = await client.request(
    {
      method: 'ping',
      params: { _meta: meta },
    },
    EmptyResultSchema,
    { signal, timeout: 5000 },
  );
  if (
    _meta?.crystalStdioWorker !== STDIO_WORKER_PROTOCOL ||
    typeof _meta.ownsRelay !== 'boolean' ||
    typeof _meta.ownsUpstream !== 'boolean'
  )
    throw new Error('MCP_WORKER_PROTOCOL_INCOMPATIBLE');
  return {
    ownsRelay: _meta.ownsRelay,
    ownsUpstream: _meta.ownsUpstream,
    upstream:
      _meta.upstream === undefined
        ? undefined
        : parseUpstreamSession(_meta.upstream),
  };
}

/** The client session stays here. Each worker owns its upstream MCP session. */
export async function startReloadableStdio(
  connectionPath: string,
  directory: string,
): Promise<boolean> {
  const source = installedWorker(directory);
  const revision = await source.revision();
  if (!revision) return false;

  const lifetime = new AbortController();
  async function openWorker(
    revision: string,
    standby: boolean,
    resume?: UpstreamSession,
  ): Promise<Worker> {
    const staged = await source.stage(revision);
    const client = new Client({ name: 'Crystal stdio bridge', version: '1' });
    const worker = { client, revision, alive: true, active: 0 };
    client.onclose = () => {
      worker.alive = false;
    };
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [
            staged.path,
            connectionPath,
            ...(standby ? ['--standby'] : []),
          ],
          // The worker's diagnostics reach the client's log for this server, beside the bridge's own.
          stderr: 'inherit',
        }),
        {
          signal: lifetime.signal,
          timeout: standby ? WORKER_START_MS : INITIAL_WORKER_START_MS,
        },
      );
      const status = await workerStatus(client, lifetime.signal, { resume });
      if (resume && status.upstream?.id !== resume.id)
        throw new Error('MCP_WORKER_SESSION_NOT_RESUMED');
      return worker;
    } catch (error) {
      await client.close().catch(() => undefined);
      throw error;
    } finally {
      await staged.dispose().catch(() => undefined);
    }
  }

  let current: Worker;
  const abortStartup = () => lifetime.abort();
  process.once('SIGINT', abortStartup);
  process.once('SIGTERM', abortStartup);
  try {
    current = await openWorker(revision, false);
  } catch {
    if (lifetime.signal.aborted) process.exit(0);
    process.stderr.write(
      'Crystal MCP could not start its reloadable worker.\n',
    );
    return false;
  } finally {
    process.off('SIGINT', abortStartup);
    process.off('SIGTERM', abortStartup);
  }
  // A listener can have other clients. An upstream session without an owned
  // listener needs its original owner only as long as we still use it.
  const owners = new Map<Worker, { relay: boolean; session?: string }>();
  let rejected: { revision: string; retryAt: number } | undefined;
  let tail: Promise<void> = Promise.resolve();
  let queued = 0;
  let closing = false;

  // Selection and the increment of the active count are one operation. Calls
  // can run concurrently once they have leased a worker.
  function enqueue<T>(action: () => Promise<T>): Promise<T> {
    queued++;
    const result = tail.then(action);
    tail = result.then(
      () => {},
      () => {},
    );
    return result.finally(() => {
      queued--;
    });
  }

  async function refresh() {
    if (closing || current.active) return;
    const revision = await source.revision();
    if (
      !revision ||
      (current.alive && revision === current.revision) ||
      (revision === rejected?.revision && Date.now() < rejected.retryAt)
    )
      return;
    let candidate: Worker;
    const previous = current;
    let status: Awaited<ReturnType<typeof workerStatus>> | undefined;
    try {
      // Resume the existing HTTP session instead of binding the new process to
      // whichever account or document happens to be open during the update.
      status = previous.alive
        ? await workerStatus(previous.client, lifetime.signal, {
            inspect: true,
          })
        : undefined;
      candidate = await openWorker(revision, true, status?.upstream);
    } catch {
      if (!closing)
        process.stderr.write(
          'Crystal MCP kept its current worker after an update could not start.\n',
        );
      rejected = { revision, retryAt: Date.now() + FAILED_UPDATE_RETRY_MS };
      return;
    }
    if (closing || !candidate.alive) {
      await candidate.client.close().catch(() => undefined);
      return;
    }
    current = candidate;
    rejected = undefined;
    if (previous.alive && (status?.ownsRelay || status?.ownsUpstream)) {
      owners.set(previous, {
        relay: status.ownsRelay,
        session: status.upstream?.id,
      });
    } else {
      await previous.client.close().catch(() => undefined);
    }
    for (const [owner, retained] of owners) {
      if (
        owner.alive &&
        (retained.relay || retained.session === status?.upstream?.id)
      )
        continue;
      owners.delete(owner);
      await owner.client.close().catch(() => undefined);
    }
    void server.sendToolListChanged().catch(() => undefined);
  }

  async function dispatch<T>(
    requestSignal: AbortSignal,
    run: (worker: Worker, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const signal = AbortSignal.any([requestSignal, lifetime.signal]);
    const worker = await enqueue(async () => {
      signal.throwIfAborted();
      await refresh();
      signal.throwIfAborted();
      const selected = current;
      if (!selected.alive)
        throw new McpToolError('The Crystal MCP worker is unavailable.');
      selected.active++;
      return selected;
    });
    try {
      return await run(worker, signal);
    } finally {
      worker.active--;
    }
  }

  const runtime: DesignMcpRuntime = {
    describe: (context) =>
      dispatch(context.signal, async ({ client }, signal) => ({
        instructions: client.getInstructions() ?? '',
        tools: (await client.listTools(undefined, { signal })).tools,
      })),
    call: (name, input, context) =>
      dispatch(context.signal, async ({ client }, signal) => {
        // Never redispatch: a transport failure can leave an edit applied.
        try {
          return parseHostResult(
            await client.callTool(
              { name, arguments: input, _meta: context.request?.meta },
              undefined,
              {
                signal,
                timeout: BRIDGE_CALL_MS,
              },
            ),
          );
        } catch (error) {
          if (
            error instanceof McpError &&
            error.code === ErrorCode.RequestTimeout
          )
            throw new McpToolError(CALL_TIMEOUT_MESSAGE);
          throw error;
        }
      }),
    readResource: (uri, context) =>
      dispatch(context.signal, ({ client }, signal) =>
        client.readResource({ uri }, { signal }),
      ),
  };
  const server = await createMcpServer(
    runtime,
    randomUUID(),
    lifetime.signal,
    { instructions: current.client.getInstructions() ?? '', tools: [] },
    // The agent's own client is connected here, so its roots are read here.
    { localAssets: 'client-roots' },
  );
  server.registerCapabilities({ tools: { listChanged: true } });
  const checking = setInterval(() => {
    if (!queued && !current.active)
      void enqueue(refresh).catch(() => undefined);
  }, UPDATE_CHECK_MS);
  checking.unref();

  async function close() {
    if (closing) return;
    closing = true;
    clearInterval(checking);
    lifetime.abort();
    await tail;
    await current.client.close().catch(() => undefined);
    await Promise.allSettled(
      [...owners.keys()].map(({ client }) => client.close()),
    );
    await server.close();
    process.exit(0);
  }
  server.onclose = () => void close();
  process.once('SIGINT', () => void close());
  process.once('SIGTERM', () => void close());
  process.stdin.once('end', () => void close());
  await server.connect(new StdioServerTransport());
  return true;
}
