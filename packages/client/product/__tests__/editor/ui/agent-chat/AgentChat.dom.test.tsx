import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentChat, type AgentChatContextValue } from '@/features/editor/ui/agent-chat';

const actions: AgentChatContextValue['actions'] = {
  setDraft: vi.fn(), send: vi.fn(async () => true), stop: vi.fn(),
  addAttachments: vi.fn(async () => {}), addPickedFiles: vi.fn(), attachLink: vi.fn(), removeAttachment: vi.fn(),
  undoTurn: vi.fn(async () => {}), retryTurn: vi.fn(async () => true),
  selectModel: vi.fn(), selectLayers: vi.fn(), zoomToFrame: vi.fn(), reloadModels: vi.fn(), dismissNotice: vi.fn(),
};

function value(): AgentChatContextValue {
  return {
    state: {
      turns: [], models: [], diagnostics: [], selectedModelId: '', modelLocked: false,
      running: false, sending: false, draft: '', attachments: [], notices: [], title: null,
    },
    actions,
    meta: { sessionId: 's1', retryableTurnId: null, undoableTurnIds: new Set(), renderLookImage: (ref) => <span>{ref}</span> },
  };
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('AgentChat compounds', () => {
  it('nests child cards in their spawn tool and opens the selected frame', async () => {
    const user = userEvent.setup();
    const chat = value();
    const child = { kind: 'child' as const, key: 'child:c1', label: 'Calm', statusLabel: 'gotowe', done: true, childSessionId: 'c1', frameId: 'variant-calm', brief: 'Spokojny układ', scoreLabel: 'Ocena: 7,5/10', items: [{ kind: 'text' as const, key: 'text:c1', text: 'Gotowe.', streaming: false }] };
    const turn: AgentChatContextValue['state']['turns'][number] = { turnId: 't1', userText: null, pending: false, phase: 'completed', review: null, outcome: null, items: [{ kind: 'tool', key: 'spawn', name: 'spawn_agents', label: 'Agenci pomocniczy', statusLabel: 'gotowe', status: 'completed', detail: null, changedIds: [], lookAssetRefs: [], photoAttribution: null, subagents: [child] }] };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    const list = screen.getByRole('list', { name: 'Podagenci' });
    const card = within(list).getByRole('group', { name: 'Calm' });
    expect(card.textContent).toContain('Spokojny układ');
    expect(card.textContent).toContain('Ocena: 7,5/10');
    expect(card.textContent).toContain('gotowe');
    await user.click(within(card).getByRole('button', { name: 'Przybliż do ramki: Calm' }));
    expect(actions.zoomToFrame).toHaveBeenCalledWith('variant-calm');
  });
  it('offers link attachment from the composer and shows its chip', async () => {
    const user = userEvent.setup();
    const chat = value();
    const link = { id: 'link-1', name: 'stripe.com/pricing', kind: 'link' as const, url: 'https://stripe.com/pricing' };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, selectedModelId: 'crystal:test', attachments: [link] } }}><AgentChat.Composer /></AgentChat.Provider>);
    expect(screen.getByText('stripe.com/pricing')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Attach link' }));
    await user.type(screen.getByLabelText('Link'), 'pexels.com');
    await user.click(screen.getByRole('button', { name: 'Attach' }));
    expect(actions.attachLink).toHaveBeenCalledWith('https://pexels.com/');
    await user.click(screen.getByRole('button', { name: 'Remove stripe.com/pricing' }));
    expect(actions.removeAttachment).toHaveBeenCalledWith('link-1');
  });
  it('links the photographer and Pexels with safe external-link attributes', () => {
    const chat = value();
    const photo = { credit: 'Photo by Ana Example on Pexels', pageUrl: 'https://www.pexels.com/photo/1/' };
    const base = { kind: 'tool' as const, key: 'photo', name: 'place_image', photoAttribution: photo, label: 'Zdjęcie: Sunlit studio', statusLabel: 'gotowe', status: 'completed' as const, detail: null, changedIds: [], lookAssetRefs: [], subagents: [] };
    const turn: AgentChatContextValue['state']['turns'][number] = { turnId: 't1', userText: null, pending: false, phase: 'completed', outcome: null, review: null, items: [base, { ...base, key: 'search', name: 'search_images', photoAttribution: null, label: 'Szukanie zdjęć (Pexels)' }] };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    const credit = screen.getByRole('link', { name: photo.credit });
    expect(credit.getAttribute('href')).toBe(photo.pageUrl);
    expect(credit.getAttribute('target')).toBe('_blank');
    expect(credit.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByRole('link', { name: 'Pexels' }).getAttribute('href')).toBe('https://www.pexels.com/');
  });

  it('does not turn an unrelated URL into a Pexels photo credit link', () => {
    const chat = value();
    const item = { kind: 'tool' as const, key: 'photo', name: 'place_image', photoAttribution: { credit: 'Photo by Someone', pageUrl: 'https://example.com/photo/1/' }, label: 'Zdjęcie: Test', statusLabel: 'gotowe', status: 'completed' as const, detail: null, changedIds: [], lookAssetRefs: [], subagents: [] };
    const turn: AgentChatContextValue['state']['turns'][number] = { turnId: 't1', userText: null, pending: false, phase: 'completed', outcome: null, review: null, items: [item] };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.queryByRole('link', { name: item.photoAttribution.credit })).toBeNull();
  });
  it('keeps streamed text and tool status available to the live log', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Build a card', pending: false, phase: 'running', outcome: null, review: null,
      items: [
        { kind: 'text', key: 'text:1', text: 'Working on the card', streaming: true },
        { kind: 'tool', key: 'tool:1', name: 'edit', photoAttribution: null, label: 'Edycja: Card', statusLabel: 'W trakcie', status: 'running', detail: null, changedIds: [], lookAssetRefs: [], subagents: [] },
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

  it('renders a turn with a tool, nested child, review and look thumbnail', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Make a hero', pending: false, phase: 'completed', outcome: null,
      items: [
        { kind: 'tool', key: 'tool:e', name: 'edit', photoAttribution: null, label: 'Edycja: Hero · 2 warstwy', statusLabel: 'Gotowe', status: 'completed', detail: 'Sprawdzenie: 1 ostrzeżenie', changedIds: ['hero'], lookAssetRefs: ['asset-1'], subagents: [] },
        { kind: 'child', key: 'child:c', label: 'Agent 1', statusLabel: 'Gotowe', done: true, childSessionId: 'c', frameId: 'f1', brief: 'Zrób kartę', scoreLabel: 'Ocena: 8/10', items: [{ kind: 'text', key: 'text:c', text: 'Dodałem kartę.', streaming: false }] },
      ],
      review: { lines: ['Ocena projektu: 7,5/10'], scores: [{ label: 'Hierarchia', score: 8 }], fixes: [{ target: 'Hero', fix: 'More air.' }] },
    };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByText('Make a hero')).toBeTruthy();
    const tool = screen.getByRole('group', { name: 'Edycja: Hero · 2 warstwy' });
    expect(within(tool).getByText('Sprawdzenie: 1 ostrzeżenie')).toBeTruthy();
    expect(screen.getByText('asset-1')).toBeTruthy();
    expect(screen.getByText('Dodałem kartę.')).toBeTruthy();
    expect(screen.getByText('Zrób kartę')).toBeTruthy();
    expect(screen.getByText('Ocena: 8/10')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Przybliż do ramki: Agent 1' }));
    expect(actions.zoomToFrame).toHaveBeenCalledWith('f1');
    const review = screen.getByRole('region', { name: 'Przegląd projektu' });
    expect(within(review).getByText('Ocena projektu: 7,5/10')).toBeTruthy();
    expect(within(review).getByText('Hero').parentElement?.textContent).toBe('Hero: More air.');
  });

  it('wires layer selection and only exposes undo for an undoable turn', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: null, pending: false, phase: 'completed', outcome: null, review: null,
      items: [{ kind: 'tool', key: 'tool:e', name: 'edit', photoAttribution: null, label: 'Edycja: Hero', statusLabel: 'Gotowe', status: 'completed', detail: null, changedIds: ['hero'], lookAssetRefs: [], subagents: [] }],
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
