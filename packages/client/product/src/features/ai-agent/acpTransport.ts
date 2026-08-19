/**
 * The product's ACP chat transport.
 *
 * Bridges the framework-neutral `ACPChatTransport` (`@repo/ai`) to whatever
 * shell can start a process, through the `agentProcess` client-host capability.
 * All ACP protocol work — the `ClientSideConnection`, the session-update → chunk
 * mapping, the permission queue — stays in `@repo/ai`, where it is unit-tested
 * without a subprocess; this file is only the adapter between the host's byte
 * pipe and the synchronous `AgentChildProcess` shape `createAgentProcess` wants.
 *
 * Returns `undefined` when the running shell cannot spawn (the browser build),
 * so the caller can offer a different provider instead of failing at send time.
 */

import {
  ACPChatTransport,
  ACP_SYSTEM_PROMPT,
  type ACPAgentDef,
  type ACPMcpConfig,
  type AgentChildProcess,
} from '@repo/ai/features/llm/acp';
import { getClientHost } from '@/platform';
import type { AgentProcessHandleV1 } from '@/platform';
import { getAcpPermissionQueue } from './acpPermission';

/** The agents the product knows how to describe, keyed by chat provider id. */
const ACP_AGENTS: Readonly<Record<string, ACPAgentDef>> = {
  'acp:claude-code': {
    id: 'claude-code',
    command: 'claude-agent-acp',
    args: [],
    installCommand: 'Install Claude Code, and Node.js so npx can fetch the ACP adapter.',
  },
};

/**
 * The agent definition for a chat provider id, or `null` when that provider is
 * not an ACP one.
 *
 * `command`/`args` are descriptive only — the host maps `id` to the real argv,
 * so the product never hands a command line across the boundary.
 */
export function acpAgentDefForProvider(providerId: string): ACPAgentDef | null {
  return ACP_AGENTS[providerId] ?? null;
}

/** Whether this shell can run ACP agents at all. */
export function acpAvailable(): boolean {
  return getClientHost().agentProcess !== undefined;
}

export function createACPChatTransport(args: {
  agentDef: ACPAgentDef;
  mcp: ACPMcpConfig;
  /** ABSOLUTE working directory; ACP's `session/new` rejects a relative one. */
  cwd: string;
}): ACPChatTransport | undefined {
  const host = getClientHost().agentProcess;
  if (!host || !host.supported.includes(args.agentDef.id)) return undefined;

  // `createAgentProcess` expects a synchronous child, but spawning is async.
  // The adapter therefore hands back a pipe immediately and buffers everything
  // written before the process exists — the ACP handshake writes its first frame
  // straight after spawn, and dropping it would hang the session.
  const spawn = (): AgentChildProcess => {
    let handle: AgentProcessHandleV1 | null = null;
    let killed = false;
    const pending: Uint8Array[] = [];
    const dataListeners = new Set<(bytes: Uint8Array) => void>();
    const closeListeners = new Set<() => void>();

    void host
      .spawn(args.agentDef.id)
      .then((live) => {
        if (killed) {
          live.kill();
          return;
        }
        handle = live;
        live.onData((bytes) => {
          for (const listener of dataListeners) listener(bytes);
        });
        live.onClose(() => {
          for (const listener of closeListeners) listener();
        });
        for (const chunk of pending) live.write(chunk);
        pending.length = 0;
      })
      .catch(() => {
        // A failed spawn is reported the same way a died process is, so the
        // transport's existing "agent went away" path surfaces it.
        for (const listener of closeListeners) listener();
      });

    return {
      stdout: {
        on: (_event, listener) => {
          dataListeners.add(listener);
        },
      },
      stderr: { on: () => {} },
      stdin: {
        write: (chunk: Uint8Array) => {
          if (handle) handle.write(chunk);
          else pending.push(chunk);
          return true;
        },
      },
      on: (event, listener) => {
        if (event === 'close' || event === 'exit') closeListeners.add(listener);
      },
      kill: () => {
        killed = true;
        handle?.kill();
        return true;
      },
    };
  };

  const permissionQueue = getAcpPermissionQueue();

  return new ACPChatTransport({
    agentDef: args.agentDef,
    mcp: args.mcp,
    cwd: args.cwd,
    systemPrompt: ACP_SYSTEM_PROMPT,
    spawn,
    onPermissionRequest: (params) => permissionQueue.request(params),
  });
}
