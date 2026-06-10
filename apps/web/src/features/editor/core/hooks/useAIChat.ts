import { useEffect, useMemo, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import type { ChatTransport, UIMessage } from 'ai';
import { useStore } from 'zustand';
import { createRenderAgentChatTransport } from '@repo/ai/agent/render-agent';
import { useAiSettingsStore } from '@/features/editor/core/stores/aiSettings';
import {
  createRenderAgentSceneAccess,
  renderAgentCommit,
} from '@/features/editor/core/engine/renderAgentSceneAccess';
import { IS_ELECTRON, type AcpMcpConfigIpc } from '@/shared/types/acpIpc';
import {
  acpAgentDefForProvider,
  createACPChatTransport,
} from '@/features/editor/core/engine/acpTransport';

/**
 * React hook over `@ai-sdk/react`'s `useChat`, driving the render-agent through
 * the in-process ToolLoop chat transport (built from the AI-settings store +
 * the live editor's `SceneAccess`/commit — the SAME execution path the existing
 * `runRenderAgent` flow uses, so chat tool calls mutate the live document).
 *
 * The transport is rebuilt whenever the relevant settings change (provider /
 * model / key / base URL / token cap). `@ai-sdk/react` keys its internal `Chat`
 * on `id`; we derive a settings-fingerprint `id` so a settings change spins up a
 * fresh chat with the new transport.
 *
 * BYO-key: provider keys live only in the client AI-settings store and are
 * injected straight into the transport — never sent to a server.
 */
export function useAIChat() {
  // Subscribe to the settings fields that affect the transport.
  const providerID = useStore(useAiSettingsStore, (s) => s.providerID);
  const modelID = useStore(useAiSettingsStore, (s) => s.modelID);
  const customBaseURL = useStore(useAiSettingsStore, (s) => s.customBaseURL);
  const customModelID = useStore(useAiSettingsStore, (s) => s.customModelID);
  const customAPIType = useStore(useAiSettingsStore, (s) => s.customAPIType);
  const maxOutputTokens = useStore(useAiSettingsStore, (s) => s.maxOutputTokens);
  const apiKey = useStore(useAiSettingsStore, (s) => s.apiKeys[s.providerID] ?? '');

  const isACP = useStore(useAiSettingsStore, (s) => s.isACPProvider());
  const toolLoopConfigured = useStore(useAiSettingsStore, (s) => s.isConfigured());

  // An `acp:*` provider is configured iff we're in Electron (a subprocess can be
  // spawned) and the provider maps to a known agent CLI. The browser build never
  // takes the ACP branch.
  const acpUsable = isACP && IS_ELECTRON && acpAgentDefForProvider(providerID) !== null;
  const isConfigured = isACP ? acpUsable : toolLoopConfigured;

  // The live MCP HTTP server config (url + token) is owned by the Electron main
  // process. Resolve it once when an ACP provider becomes usable.
  const [mcpConfig, setMcpConfig] = useState<AcpMcpConfigIpc | null>(null);
  useEffect(() => {
    if (!acpUsable || typeof window === 'undefined' || !window.acp) {
      setMcpConfig(null);
      return;
    }
    let cancelled = false;
    void window.acp.getMcpConfig().then((cfg) => {
      if (!cancelled) setMcpConfig(cfg);
    });
    return () => {
      cancelled = true;
    };
  }, [acpUsable]);

  // A fingerprint that changes only when the transport must be rebuilt. The api
  // key is intentionally part of it (a new key → new transport) but never logged.
  const fingerprint = `${providerID}|${modelID}|${customModelID}|${customBaseURL}|${customAPIType}|${maxOutputTokens}|${apiKey ? 'k' : ''}|${mcpConfig ? 'mcp' : ''}`;

  const transport = useMemo<ChatTransport<UIMessage> | undefined>(() => {
    if (isACP) {
      if (!acpUsable || !mcpConfig) return undefined;
      const agentDef = acpAgentDefForProvider(providerID);
      if (!agentDef) return undefined;
      return createACPChatTransport({ agentDef, mcp: mcpConfig });
    }
    if (!toolLoopConfigured) return undefined;
    return createRenderAgentChatTransport({
      sceneAccess: createRenderAgentSceneAccess(),
      commit: renderAgentCommit,
      modelConfig: {
        providerID,
        apiKey,
        modelID,
        customModelID,
        customBaseURL,
        customAPIType,
      },
      maxOutputTokens,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fingerprint captures the inputs
  }, [fingerprint, isConfigured]);

  const chat = useChat<UIMessage>({ id: fingerprint, transport });

  return {
    ...chat,
    isConfigured,
  };
}
