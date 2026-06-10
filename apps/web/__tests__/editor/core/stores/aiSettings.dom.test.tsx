import { beforeEach, describe, expect, it, vi } from 'vitest';

// jsdom in this project doesn't ship a usable localStorage; install a minimal
// in-memory shim before importing the store so the persist middleware writes
// somewhere we can assert against.
const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => void memory.set(k, v),
  removeItem: (k: string) => void memory.delete(k),
  clear: () => memory.clear(),
  key: (i: number) => [...memory.keys()][i] ?? null,
  get length() {
    return memory.size;
  },
});

const { useAiSettingsStore } = await import('@/features/editor/core/stores/aiSettings');

function reset() {
  memory.clear();
  useAiSettingsStore.setState(useAiSettingsStore.getInitialState());
}

beforeEach(() => {
  reset();
});

describe('useAiSettingsStore — defaults', () => {
  it('starts on the default provider + model, not configured (no key)', () => {
    const s = useAiSettingsStore.getState();
    expect(s.providerID).toBe('anthropic');
    expect(s.modelID).toBe('claude-3-5-sonnet-latest');
    expect(s.isConfigured()).toBe(false);
    expect(s.isACPProvider()).toBe(false);
  });
});

describe('useAiSettingsStore — api keys per provider', () => {
  it('stores the api key under the active provider and reads it back', () => {
    const { setApiKey } = useAiSettingsStore.getState();
    setApiKey('sk-ant-123');
    expect(useAiSettingsStore.getState().apiKey()).toBe('sk-ant-123');
    expect(useAiSettingsStore.getState().isConfigured()).toBe(true);
  });

  it('keeps separate keys per provider', () => {
    const store = useAiSettingsStore.getState();
    store.setApiKey('sk-ant');
    store.setProvider('openai');
    expect(useAiSettingsStore.getState().apiKey()).toBe('');
    useAiSettingsStore.getState().setApiKey('sk-openai');
    expect(useAiSettingsStore.getState().apiKey()).toBe('sk-openai');

    // switching back restores the original key
    useAiSettingsStore.getState().setProvider('anthropic');
    expect(useAiSettingsStore.getState().apiKey()).toBe('sk-ant');
  });
});

describe('useAiSettingsStore — provider switch resets the model', () => {
  it('selects the provider default model on switch', () => {
    const store = useAiSettingsStore.getState();
    store.setProvider('openai');
    expect(useAiSettingsStore.getState().modelID).toBe('gpt-4o');
    useAiSettingsStore.getState().setProvider('google');
    expect(useAiSettingsStore.getState().modelID).toBe('gemini-2.0-flash');
  });
});

describe('useAiSettingsStore — isConfigured for *-compatible', () => {
  it('requires a base URL for openai-compatible', () => {
    const store = useAiSettingsStore.getState();
    store.setProvider('openai-compatible');
    useAiSettingsStore.getState().setApiKey('sk-x');
    // no base URL yet
    expect(useAiSettingsStore.getState().isConfigured()).toBe(false);
    useAiSettingsStore.getState().setCustomBaseURL('http://localhost:1234/v1');
    expect(useAiSettingsStore.getState().isConfigured()).toBe(true);
  });
});

describe('useAiSettingsStore — persistence', () => {
  it('round-trips persisted fields through localStorage', () => {
    const store = useAiSettingsStore.getState();
    store.setApiKey('sk-persist');
    store.setProvider('openai');
    useAiSettingsStore.getState().setApiKey('sk-openai-persist');
    useAiSettingsStore.getState().setMaxOutputTokens(8000);

    const raw = localStorage.getItem('ai-settings');
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!) as { state: Record<string, unknown> };
    expect(parsed.state.providerID).toBe('openai');
    expect(parsed.state.maxOutputTokens).toBe(8000);
    expect((parsed.state.apiKeys as Record<string, string>).anthropic).toBe('sk-persist');
    expect((parsed.state.apiKeys as Record<string, string>).openai).toBe('sk-openai-persist');
  });
});

describe('useAiSettingsStore — toModelConfig', () => {
  it('produces a ChatModelConfig for the active provider', () => {
    const store = useAiSettingsStore.getState();
    store.setApiKey('sk-cfg');
    const config = useAiSettingsStore.getState().toModelConfig();
    expect(config).toMatchObject({
      providerID: 'anthropic',
      apiKey: 'sk-cfg',
      modelID: 'claude-3-5-sonnet-latest',
    });
  });
});
