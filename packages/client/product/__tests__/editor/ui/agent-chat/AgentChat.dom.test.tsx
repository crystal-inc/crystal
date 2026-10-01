import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentChat, type AgentChatContextValue } from '@/features/editor/ui/agent-chat';

const actions: AgentChatContextValue['actions'] = {
  setDraft: vi.fn(), send: vi.fn(async () => true), stop: vi.fn(),
  undoTurn: vi.fn(async () => {}), retryTurn: vi.fn(async () => true),
  selectModel: vi.fn(), selectLayers: vi.fn(), reloadModels: vi.fn(), dismissNotice: vi.fn(),
};

function value(): AgentChatContextValue {
  return {
    state: {
      turns: [], models: [], diagnostics: [], selectedModelId: '', modelLocked: false,
      running: false, sending: false, draft: '', notices: [], title: null,
    },
    actions,
    meta: { sessionId: 's1', retryableTurnId: null, undoableTurnIds: new Set(), renderLookImage: (ref) => <span>{ref}</span> },
  };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('AgentChat compounds', () => {
  it('keeps streamed text and tool status available to the live log', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Build a card', pending: false, phase: 'running', outcome: null, review: null,
      items: [
        { kind: 'text', key: 'text:1', text: 'Working on the card', streaming: true },
        { kind: 'tool', key: 'tool:1', label: 'Edycja: Card', statusLabel: 'W trakcie', status: 'running', detail: null, changedIds: [], lookAssetRefs: [] },
      ],
    };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    const log = screen.getByRole('log', { name: 'Rozmowa z agentem' });
    expect(log.getAttribute('aria-live')).toBe('polite');
    for (const text of ['Working on the card', 'W trakcie']) {
      const node = within(log).getByText(text);
      expect(node.closest('[aria-busy="true"]')).toBeNull();
    }
  });

  it('renders a turn with a tool, nested child, review and look thumbnail', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Make a hero', pending: false, phase: 'completed', outcome: null,
      items: [
        { kind: 'tool', key: 'tool:e', label: 'Edycja: Hero · 2 warstwy', statusLabel: 'Gotowe', status: 'completed', detail: 'Sprawdzenie: 1 ostrzeżenie', changedIds: ['hero'], lookAssetRefs: ['asset-1'] },
        { kind: 'child', key: 'child:c', label: 'Agent 1', statusLabel: 'Gotowe', done: true, items: [{ kind: 'text', key: 'text:c', text: 'Dodałem kartę.', streaming: false }] },
      ],
      review: { lines: ['Ocena projektu: 7,5/10'], scores: [{ label: 'Hierarchia', score: 8 }], fixes: [{ target: 'Hero', fix: 'More air.' }] },
    };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByText('Make a hero')).toBeTruthy();
    const tool = screen.getByRole('group', { name: 'Edycja: Hero · 2 warstwy' });
    expect(within(tool).getByText('Sprawdzenie: 1 ostrzeżenie')).toBeTruthy();
    expect(screen.getByText('asset-1')).toBeTruthy();
    expect(screen.getByText('Dodałem kartę.')).toBeTruthy();
    const review = screen.getByRole('region', { name: 'Przegląd projektu' });
    expect(within(review).getByText('Ocena projektu: 7,5/10')).toBeTruthy();
    expect(within(review).getByText('Hero').parentElement?.textContent).toBe('Hero: More air.');
  });

  it('wires layer selection and only exposes undo for an undoable turn', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: null, pending: false, phase: 'completed', outcome: null, review: null,
      items: [{ kind: 'tool', key: 'tool:e', label: 'Edycja: Hero', statusLabel: 'Gotowe', status: 'completed', detail: null, changedIds: ['hero'], lookAssetRefs: [] }],
    };
    const view = render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.queryByRole('button', { name: 'Cofnij turę' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Zaznacz zmienione warstwy: Edycja: Hero' }));
    expect(actions.selectLayers).toHaveBeenCalledWith(['hero']);
    view.rerender(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] }, meta: { ...chat.meta, undoableTurnIds: new Set(['t1']) } }}><AgentChat.Timeline /></AgentChat.Provider>);
    await user.click(screen.getByRole('button', { name: 'Cofnij turę' }));
    expect(actions.undoTurn).toHaveBeenCalledWith('t1');
  });

  it('shows a loading thumbnail and later its image', () => {
    const view = render(<AgentChat.LookThumbnail src={null} />);
    expect(screen.getByRole('img', { name: 'Podgląd projektu' }).getAttribute('aria-busy')).toBe('true');
    view.rerender(<AgentChat.LookThumbnail src='data:image/png;base64,iVBORw0KGgo=' />);
    expect((screen.getByRole('img', { name: 'Podgląd projektu' }) as HTMLImageElement).getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('offers retry only when the outcome belongs to the retryable turn', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Try again', pending: false, phase: 'failed', items: [], review: null,
      outcome: { id: 'failed', severity: 'error', message: 'Model unavailable', action: 'retry-turn' },
    };
    const state = { ...chat.state, turns: [turn] };
    const view = render(<AgentChat.Provider value={{ ...chat, state }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByText('Model unavailable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Spróbuj ponownie' })).toBeNull();
    view.rerender(<AgentChat.Provider value={{ ...chat, state, meta: { ...chat.meta, retryableTurnId: 't1' } }}><AgentChat.Timeline /></AgentChat.Provider>);
    await user.click(screen.getByRole('button', { name: 'Spróbuj ponownie' }));
    expect(actions.retryTurn).toHaveBeenCalledWith('t1');
  });
});
