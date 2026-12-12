import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { AgentCatalog } from '@repo/api-contracts';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAgentAccessModeStorage } from '@/features/agent/application/agentAccessModeStorage';
import {
  createAgentSessionService,
  type AgentSessionService,
} from '@/features/agent/application/agentSessionService';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentAccessMode } from '@/features/agent/hooks/useAgentAccessMode';
import { useAgentChatCore } from '@/features/agent/hooks/useAgentChatCore';
import { agentQueryKeys } from '@/features/agent/queries/queryKeys';
import type { ApiClient } from '@/shared/api/client';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../_fakeAgentSessionService';

vi.mock('@/features/editor/core/hooks', () => ({
  usePages: () => ({ activePageId: 'page-1' }),
  useSelectedIds: () => [],
  useSceneGraph: () => null,
  useSelectionActions: () => ({ setSelection: vi.fn() }),
}));

const service = () =>
  createAgentSessionService({
    api: {} as Pick<ApiClient, 'agent'>,
    draftAccountId: 'account-a',
    getAuthorization: async () => ({
      credential: '',
      credentials: 'omit',
      headers: {},
    }),
    connectDevice: async () => {
      throw new Error('Unexpected device bridge');
    },
    uploadBaseUrl: '',
  });

let owner: AgentSessionService;
const catalog: AgentCatalog = {
  registry: 'current',
  agents: [
    {
      id: 'acp:gemini',
      displayName: 'Gemini',
      tier: 'popular',
      signIn: 'signed-in',
      accessModes: ['ask', 'accept-edits', 'full-access'],
    },
    {
      id: 'claude',
      displayName: 'Claude Code',
      tier: 'popular',
      signIn: 'signed-in',
      accessModes: ['full-access', 'approve-for-me', 'ask', 'accept-edits'],
    },
  ],
};
const input = {
  sessionKey: 'chat-1',
  agentId: 'acp:gemini',
  local: true,
} as const;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={owner.queries.client}>
    <AgentSessionProvider service={owner}>{children}</AgentSessionProvider>
  </QueryClientProvider>
);

beforeEach(() => {
  localStorage.clear();
  owner = service();
  owner.queries.client.setQueryData(agentQueryKeys.catalog(), catalog);
});

afterEach(() => owner.dispose());

it('sets the conversation mode immediately and restores it on remount', () => {
  const first = renderHook(() => useAgentAccessMode(input), { wrapper });
  expect(first.result.current.mode).toBe('full-access');
  expect(first.result.current.modes).toEqual([
    'ask',
    'accept-edits',
    'full-access',
  ]);
  act(() => first.result.current.setMode('ask'));
  expect(first.result.current.mode).toBe('ask');
  first.unmount();
  owner.dispose();
  owner = service();
  owner.queries.client.setQueryData(agentQueryKeys.catalog(), catalog);

  const reopened = renderHook(() => useAgentAccessMode(input), { wrapper });
  expect(reopened.result.current.mode).toBe('ask');
});

it('exposes no access mode for a hosted conversation', () => {
  const { result } = renderHook(
    () => useAgentAccessMode({ ...input, local: false }),
    { wrapper },
  );
  expect(result.current.mode).toBeNull();
  expect(result.current.modes).toEqual([]);
});

it('persists the safe fallback when selecting a different agent in the same chat', async () => {
  const claude = {
    ...SCRIPTED_MODEL,
    id: 'device:claude-code-cli:sonnet',
    executionLocation: 'device' as const,
  };
  const gemini = { ...claude, id: 'device:acp:gemini:gemini-pro' };
  const fake = createFakeAgentSessionService({
    models: [claude, gemini],
    sessions: [
      {
        sessionId: 'chat-1',
        documentId: 'doc-1',
        title: null,
        lastTurn: null,
        createdAt: new Date(0).toISOString(),
        model: { id: claude.id, executionLocation: 'device' },
      },
    ],
  });
  owner.dispose();
  const storage = createAgentAccessModeStorage('account-a');
  owner = {
    ...fake.service,
    accessModes: storage,
    isOnDeviceSession: () => true,
    dispose() {
      storage.dispose();
      fake.service.dispose();
    },
  };
  owner.queries.client.setQueryData(agentQueryKeys.catalog(), catalog);
  const { result } = renderHook(
    () =>
      useAgentChatCore({
        documentId: 'doc-1',
        sessionId: 'chat-1',
        draftModelId: null,
        onOpenSession: vi.fn(),
        onNewChat: vi.fn(),
      }),
    { wrapper },
  );
  await waitFor(() =>
    expect(result.current.state.selectedModelId).toBe(claude.id),
  );
  expect(result.current.state.accessModes).toEqual([
    'ask',
    'accept-edits',
    'approve-for-me',
    'full-access',
  ]);
  expect(result.current.state.notices).toEqual([]);
  act(() => result.current.actions.setAccessMode('approve-for-me'));
  expect(result.current.state.accessMode).toBe('approve-for-me');
  expect(result.current.state.notices).toEqual([]);
  act(() => result.current.actions.selectModel(gemini.id));
  expect(result.current.state.selectedModelId).toBe(gemini.id);
  expect(result.current.state.accessMode).toBe('ask');
  expect(storage.read('chat-1')).toBe('ask');
});
