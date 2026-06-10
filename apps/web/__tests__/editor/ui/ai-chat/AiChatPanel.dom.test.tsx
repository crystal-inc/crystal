import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { ChatTransport, UIMessage, UIMessageChunk } from 'ai';

// In-memory localStorage shim (jsdom here doesn't ship a usable one).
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

// Mock the render-agent transport builder so no real provider model is built.
// The fake transport streams a text part + a tool call so the panel renders both.
const fakeChunks: UIMessageChunk[] = [
  { type: 'start' },
  { type: 'start-step' },
  { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', delta: 'Drew a ' },
  { type: 'text-delta', id: 't1', delta: 'rectangle.' },
  { type: 'text-end', id: 't1' },
  {
    type: 'tool-input-available',
    toolCallId: 'tc1',
    toolName: 'create_rectangle',
    input: { width: 100 },
  },
  { type: 'finish-step' },
  { type: 'finish' },
];

const sendMessages = vi.fn(
  async (): Promise<ReadableStream<UIMessageChunk>> =>
    new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const c of fakeChunks) controller.enqueue(c);
        controller.close();
      },
    }),
);

const fakeTransport: ChatTransport<UIMessage> = {
  sendMessages,
  reconnectToStream: async () => null,
};

vi.mock('@repo/ai/agent/render-agent', () => ({
  createRenderAgentChatTransport: vi.fn(() => fakeTransport),
}));

// SceneAccess + commit are only referenced (not executed) by the mocked builder.
vi.mock('@/features/editor/core/engine/renderAgentSceneAccess', () => ({
  createRenderAgentSceneAccess: vi.fn(() => ({})),
  renderAgentCommit: vi.fn(),
}));

const { renderWithDoc } = await import('../../../_test-utils');
const { AiChatPanel } = await import('@/features/editor/ui/editor/ai-chat/AiChatPanel');
const { useAiChatPanelStore } = await import('@/features/editor/core/stores/aiChatPanel');
const { useAiSettingsStore } = await import('@/features/editor/core/stores/aiSettings');

beforeEach(() => {
  cleanup();
  sendMessages.mockClear();
  memory.clear();
  useAiSettingsStore.setState(useAiSettingsStore.getInitialState());
  useAiChatPanelStore.setState({ open: true });
});

describe('AiChatPanel', () => {
  it('renders nothing when closed', async () => {
    useAiChatPanelStore.setState({ open: false });
    await renderWithDoc(<AiChatPanel />);
    expect(screen.queryByText('AI Chat')).toBeNull();
  });

  it('shows a configure hint when no api key is set', async () => {
    await renderWithDoc(<AiChatPanel />);
    expect(screen.getByText(/Wprowadź klucz API/)).toBeTruthy();
  });

  it('sends a prompt and renders the user message + streamed assistant text + tool call', async () => {
    // Configure a key so the transport is built and sending is enabled.
    useAiSettingsStore.getState().setApiKey('sk-test');

    const { user } = await renderWithDoc(<AiChatPanel />);

    const input = screen.getByPlaceholderText('Zapytaj o cokolwiek');
    await user.type(input, 'draw a rectangle');
    await user.keyboard('{Enter}');

    // The transport was invoked.
    await waitFor(() => expect(sendMessages).toHaveBeenCalledTimes(1));

    // User message renders.
    expect(await screen.findByText('draw a rectangle')).toBeTruthy();
    // Streamed assistant text renders (deltas concatenated).
    expect(await screen.findByText('Drew a rectangle.')).toBeTruthy();
    // Tool-call indicator renders.
    expect(await screen.findByText('create_rectangle')).toBeTruthy();
  });
});
