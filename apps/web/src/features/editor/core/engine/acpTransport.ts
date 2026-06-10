import {
  ACPChatTransport,
  ACP_SYSTEM_PROMPT,
  type ACPAgentDef,
  type ACPMcpConfig,
  type AgentChildProcess,
} from '@repo/ai/features/llm/acp';
import type { AcpProcessChannel, AcpBridge } from '@/shared/types/acpIpc';
import { useAiSettingsStore } from '@/features/editor/core/stores/aiSettings';
import { getAcpPermissionQueue } from '@/features/editor/core/stores/acpPermission';

/**
 * Renderer-side ACP transport factory. Bridges the framework-neutral
 * `ACPChatTransport` (`@repo/ai`) to the Electron MAIN process over the
 * `window.acp` IPC channel.
 *
 * The subprocess lives in MAIN (the renderer has no `child_process`); MAIN pipes
 * its stdio bytes over IPC. Here we adapt that IPC channel into the synchronous
 * `AgentChildProcess` shape `createAgentProcess` expects, so all ACP protocol +
 * `ClientSideConnection` logic stays renderer-side and reuses the tested
 * framework-neutral pieces unchanged.
 *
 * Returns `undefined` when the ACP bridge is absent (non-Electron build) — the
 * caller falls back to the in-process ToolLoop transport.
 */
export function createACPChatTransport(args: {
  agentDef: ACPAgentDef;
  mcp: ACPMcpConfig;
}): ACPChatTransport | undefined {
  const bridge: AcpBridge | undefined = typeof window !== 'undefined' ? window.acp : undefined;
  if (!bridge) return undefined;

  // The IPC channel is opened lazily on the first (and only) spawn call. We hold
  // it here so the close listener and the synchronous adapter share one channel.
  let channel: AcpProcessChannel | null = null;
  const closeListeners = new Set<() => void>();

  const spawn = (command: string, cmdArgs: string[]): AgentChildProcess => {
    channel = bridge.spawn({
      id: args.agentDef.id,
      command,
      args: cmdArgs,
      cwd: '.',
    });
    const ch = channel;
    ch.onClose((info) => {
      for (const cb of closeListeners) cb();
      void info;
    });
    return {
      stdout: {
        on: (_event, listener) => {
          ch.onData((bytes) => listener(bytes));
        },
      },
      stderr: { on: () => {} },
      stdin: {
        write: (chunk: Uint8Array) => {
          ch.write(chunk);
          return true;
        },
      },
      on: (event, listener) => {
        if (event === 'close' || event === 'exit') closeListeners.add(listener);
      },
      kill: () => {
        ch.kill();
        return true;
      },
    };
  };

  const permissionQueue = getAcpPermissionQueue();

  return new ACPChatTransport({
    agentDef: args.agentDef,
    mcp: args.mcp,
    systemPrompt: ACP_SYSTEM_PROMPT,
    spawn,
    onPermissionRequest: (params) => permissionQueue.request(params),
  });
}

/** Reads the configured ACP agent def for the active `acp:*` provider. */
export function activeAcpAgentDef(): ACPAgentDef | null {
  const providerID = useAiSettingsStore.getState().providerID;
  return acpAgentDefForProvider(providerID);
}

/**
 * Maps an `acp:<agent>` provider id to its CLI definition. Only a small fixed set
 * of coding-agent CLIs are supported. Extend this map to add an agent.
 */
export function acpAgentDefForProvider(providerID: string): ACPAgentDef | null {
  switch (providerID) {
    case 'acp:claude-code':
      return {
        id: 'claude-code',
        command: 'claude',
        args: ['--acp'],
        installCommand: 'npm i -g @anthropic-ai/claude-code',
      };
    case 'acp:gemini':
      return {
        id: 'gemini',
        command: 'gemini',
        args: ['--experimental-acp'],
      };
    default:
      return null;
  }
}
