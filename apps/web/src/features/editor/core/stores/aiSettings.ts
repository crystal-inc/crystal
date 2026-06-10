import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  DEFAULT_AI_MODEL,
  DEFAULT_AI_PROVIDER,
  getProviderDef,
  type ChatModelConfig,
  type ChatProviderID,
} from '@repo/ai/features/llm/chat';

/**
 * AI chat settings — the React/Zustand replacement for the reference's Vue
 * `storage.ts`. BYO-key: every value here is USER-ENTERED in their own browser
 * and persisted to localStorage. These are the user's own provider keys for the
 * user's own browser session — distinct from the stock-photo BFF, which keeps
 * SERVER-side keys server-side and is never exposed to the client. Provider keys
 * NEVER leave this client store (no network, no `import.meta.env`, no server
 * round-trip): they're injected straight into the in-process chat transport.
 *
 * API keys are kept per provider (`apiKeys[providerID]`), mirroring the
 * reference's `ai-key:<id>` storage, so switching providers doesn't clobber a
 * previously-entered key.
 */
interface AiSettingsState {
  providerID: ChatProviderID;
  /** Per-provider api keys (mirrors the reference's `ai-key:<id>` scheme). */
  apiKeys: Partial<Record<ChatProviderID, string>>;
  modelID: string;
  customBaseURL: string;
  customModelID: string;
  customAPIType: 'completions' | 'responses';
  maxOutputTokens: number;
  /** Stock-photo provider keys (used client-side by the render-agent tools). */
  pexelsApiKey: string;
  unsplashAccessKey: string;

  // actions
  setProvider: (id: ChatProviderID) => void;
  setApiKey: (key: string) => void;
  setModelID: (id: string) => void;
  setCustomBaseURL: (url: string) => void;
  setCustomModelID: (id: string) => void;
  setCustomAPIType: (type: 'completions' | 'responses') => void;
  setMaxOutputTokens: (n: number) => void;
  setPexelsApiKey: (key: string) => void;
  setUnsplashAccessKey: (key: string) => void;

  // derived (called as functions so they always read live state)
  /** The api key for the ACTIVE provider, or '' if none entered. */
  apiKey: () => string;
  /** ACP providers (`acp:*`) don't use direct API models — none today, future-proof. */
  isACPProvider: () => boolean;
  /** Whether the active provider is ready to run (key present + base URL if required). */
  isConfigured: () => boolean;
  /** Build a `ChatModelConfig` for the active provider. */
  toModelConfig: () => ChatModelConfig;
}

const DEFAULT_MAX_OUTPUT_TOKENS = 16384;

export const useAiSettingsStore = create<AiSettingsState>()(
  persist(
    (set, get) => ({
      providerID: DEFAULT_AI_PROVIDER,
      apiKeys: {},
      modelID: DEFAULT_AI_MODEL,
      customBaseURL: '',
      customModelID: '',
      customAPIType: 'completions',
      maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS,
      pexelsApiKey: '',
      unsplashAccessKey: '',

      setProvider: (id) => {
        // Switching provider pre-selects its default model (mirrors the
        // reference's `watch(providerID, …)` effect).
        const def = getProviderDef(id);
        set({ providerID: id, modelID: def?.defaultModel ?? get().modelID });
      },
      setApiKey: (key) =>
        set((s) => ({ apiKeys: { ...s.apiKeys, [s.providerID]: key } })),
      setModelID: (id) => set({ modelID: id }),
      setCustomBaseURL: (url) => set({ customBaseURL: url }),
      setCustomModelID: (id) => set({ customModelID: id }),
      setCustomAPIType: (type) => set({ customAPIType: type }),
      setMaxOutputTokens: (n) => set({ maxOutputTokens: n }),
      setPexelsApiKey: (key) => set({ pexelsApiKey: key }),
      setUnsplashAccessKey: (key) => set({ unsplashAccessKey: key }),

      apiKey: () => get().apiKeys[get().providerID] ?? '',
      isACPProvider: () => get().providerID.startsWith('acp:'),
      isConfigured: () => {
        const s = get();
        if (s.isACPProvider()) return false; // no ACP transport in the browser host
        if (!s.apiKey()) return false;
        const def = getProviderDef(s.providerID);
        if (def?.needsBaseURL && !s.customBaseURL) return false;
        return true;
      },
      toModelConfig: () => {
        const s = get();
        return {
          providerID: s.providerID,
          apiKey: s.apiKey(),
          modelID: s.modelID,
          customModelID: s.customModelID,
          customBaseURL: s.customBaseURL,
          customAPIType: s.customAPIType,
        };
      },
    }),
    {
      name: 'ai-settings',
      // Only the data fields persist — action/derived functions are recreated on
      // each load and must not be serialized.
      partialize: (s) => ({
        providerID: s.providerID,
        apiKeys: s.apiKeys,
        modelID: s.modelID,
        customBaseURL: s.customBaseURL,
        customModelID: s.customModelID,
        customAPIType: s.customAPIType,
        maxOutputTokens: s.maxOutputTokens,
        pexelsApiKey: s.pexelsApiKey,
        unsplashAccessKey: s.unsplashAccessKey,
      }),
    },
  ),
);
