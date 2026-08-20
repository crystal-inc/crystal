/**
 * The native `agentProcess` client-host capability: start an external ACP agent
 * CLI through the Tauri commands in `src-tauri/src/acp_agent`.
 *
 * The Rust side owns the argv for each supported agent id, so nothing crossing
 * this boundary can name a command to run. Here we only correlate one spawn with
 * its byte stream: `acp://data` and `acp://close` are app-wide events carrying a
 * `spawn_id`, so each handle filters for its own.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { AgentProcessHandleV1, AgentProcessHost } from '@repo/product/platform';

/** Agent ids `src-tauri/src/acp_agent` knows how to start. */
const SUPPORTED_AGENTS = ['claude-code'] as const;

interface DataEvent {
  spawn_id: string;
  bytes: number[];
}

interface CloseEvent {
  spawn_id: string;
  unexpected: boolean;
}

let spawnCounter = 0;

export function createAgentProcessHost(): AgentProcessHost {
  return {
    supported: SUPPORTED_AGENTS,
    workingDirectory: () => invoke<string>('acp_agent_working_dir'),
    async spawn(agentId: string): Promise<AgentProcessHandleV1> {
      const spawnId = `acp-${(spawnCounter += 1)}`;
      const dataListeners = new Set<(bytes: Uint8Array) => void>();
      const closeListeners = new Set<(info: { unexpected: boolean }) => void>();
      const unlisteners: UnlistenFn[] = [];

      // Subscribed BEFORE the spawn command so an agent that writes (or dies)
      // immediately cannot slip its first frames past us.
      unlisteners.push(
        await listen<DataEvent>('acp://data', (event) => {
          if (event.payload.spawn_id !== spawnId) return;
          const bytes = Uint8Array.from(event.payload.bytes);
          for (const listener of dataListeners) listener(bytes);
        }),
        await listen<CloseEvent>('acp://close', (event) => {
          if (event.payload.spawn_id !== spawnId) return;
          for (const listener of closeListeners) {
            listener({ unexpected: event.payload.unexpected });
          }
          for (const unlisten of unlisteners) unlisten();
        }),
      );

      try {
        await invoke('acp_agent_spawn', {
          request: { spawn_id: spawnId, agent_id: agentId },
        });
      } catch (error: unknown) {
        for (const unlisten of unlisteners) unlisten();
        throw error;
      }

      return {
        write(bytes) {
          void invoke('acp_agent_write', {
            spawnId,
            bytes: Array.from(bytes),
          });
        },
        onData(listener) {
          dataListeners.add(listener);
        },
        onClose(listener) {
          closeListeners.add(listener);
        },
        kill() {
          void invoke('acp_agent_kill', { spawnId });
        },
      };
    },
  };
}
