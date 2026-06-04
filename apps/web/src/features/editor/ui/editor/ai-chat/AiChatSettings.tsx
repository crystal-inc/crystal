import { useStore } from 'zustand';
import { AI_PROVIDERS, getProviderDef } from '@repo/ai/features/llm/chat';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAiSettingsStore } from '@/features/editor/core/stores/aiSettings';
import { IS_ELECTRON } from '@/shared/types/acpIpc';

const fieldClass = cn(
  'w-full rounded-lg bg-panel-input-bg px-2.5 py-1.5 text-sm text-foreground',
  'placeholder:text-foreground/40 outline-none',
);

/**
 * Inline AI settings — provider, model, and the BYO api key. All values live in
 * the client `aiSettings` store (persisted to localStorage); the key is the
 * user's own provider key for their own browser and is injected straight into
 * the in-process transport (never sent to a server). Live: enter a key and the
 * next message uses it immediately (Vite HMR keeps the session — no restart).
 */
export function AiChatSettings() {
  const providerID = useStore(useAiSettingsStore, (s) => s.providerID);
  const modelID = useStore(useAiSettingsStore, (s) => s.modelID);
  const customBaseURL = useStore(useAiSettingsStore, (s) => s.customBaseURL);
  const customModelID = useStore(useAiSettingsStore, (s) => s.customModelID);
  const apiKey = useStore(useAiSettingsStore, (s) => s.apiKeys[s.providerID] ?? '');

  const setProvider = useAiSettingsStore((s) => s.setProvider);
  const setModelID = useAiSettingsStore((s) => s.setModelID);
  const setApiKey = useAiSettingsStore((s) => s.setApiKey);
  const setCustomBaseURL = useAiSettingsStore((s) => s.setCustomBaseURL);
  const setCustomModelID = useAiSettingsStore((s) => s.setCustomModelID);

  const def = getProviderDef(providerID);
  const isCompatible = providerID === 'openai-compatible' || providerID === 'anthropic-compatible';
  const isACP = def?.isACP === true;
  // ACP providers spawn a CLI subprocess — only possible in the Electron build.
  // In the browser they're disabled (shown with a note).
  const providerOptions = AI_PROVIDERS.filter((p) => IS_ELECTRON || !p.isACP);

  return (
    <div className="flex flex-col gap-2 border-b border-glass-border px-3 py-3">
      <label className="flex flex-col gap-1">
        <span className="text-xs text-foreground-secondary">Provider</span>
        <select
          className={fieldClass}
          value={providerID}
          onChange={(e) => setProvider(e.target.value as typeof providerID)}
        >
          {providerOptions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {!IS_ELECTRON && (
          <span className="text-[11px] text-foreground-secondary">
            Agenci ACP (Claude Code, Gemini CLI) są dostępni tylko w aplikacji
            desktopowej.
          </span>
        )}
      </label>

      {isACP ? (
        <span className="text-xs text-foreground-secondary">
          Ten agent uruchamia własne CLI i łączy się z narzędziami edytora przez
          serwer MCP. Klucz API nie jest wymagany.
        </span>
      ) : def && def.models.length > 0 && !isCompatible ? (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-foreground-secondary">Model</span>
          <select className={fieldClass} value={modelID} onChange={(e) => setModelID(e.target.value)}>
            {def.models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-foreground-secondary">Model ID</span>
          <input
            className={fieldClass}
            value={customModelID}
            onChange={(e) => setCustomModelID(e.target.value)}
            placeholder="np. local-model"
          />
        </label>
      )}

      {isCompatible && (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-foreground-secondary">Base URL</span>
          <input
            className={fieldClass}
            value={customBaseURL}
            onChange={(e) => setCustomBaseURL(e.target.value)}
            placeholder="http://localhost:1234/v1"
          />
        </label>
      )}

      {!isACP && (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-foreground-secondary">API key</span>
          <input
            type="password"
            className={fieldClass}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="sk-…"
            autoComplete="off"
          />
        </label>
      )}
    </div>
  );
}
