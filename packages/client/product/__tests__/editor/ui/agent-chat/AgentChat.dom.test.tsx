import { act, cleanup, render, screen, within } from '@testing-library/react';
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

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); });

describe('AgentChat compounds', () => {
  it('shows a live run timer and freezes its duration when the turn completes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T10:00:03.000Z'));
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Make a hero', attachmentCount: 0, pending: false, phase: 'running', outcome: null, review: null, items: [],
      timing: { startedAtMs: Date.parse('2026-10-01T10:00:03.000Z'), endedAtMs: null },
    };
    const view = render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByRole('timer').textContent).toContain('Working for 0s');
    act(() => vi.advanceTimersByTime(65_000));
    expect(screen.getByRole('timer').textContent).toContain('Working for 1m 5s');
    const done = { ...turn, phase: 'completed' as const, timing: { startedAtMs: Date.parse('2026-10-01T10:00:03.000Z'), endedAtMs: Date.parse('2026-10-01T10:01:08.000Z') } };
    view.rerender(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [done] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByRole('timer').textContent).toContain('Worked for 1m 5s');
    act(() => vi.advanceTimersByTime(15_000));
    expect(screen.getByRole('timer').textContent).toContain('Worked for 1m 5s');
  });
  it('shows queue progress and the final elapsed time for a stopped run', () => {
    const chat = value();
    const queued: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Make a hero', attachmentCount: 0, pending: true, phase: 'queued', timing: null, outcome: null, review: null, items: [],
    };
    const view = render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [queued] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByRole('status').textContent).toContain('Starting…');
    view.rerender(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [{ ...queued, pending: false }] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByRole('status').textContent).toContain('Queued');
    const failed = { ...queued, pending: false, phase: 'failed' as const, timing: { startedAtMs: Date.parse('2026-10-01T10:00:03.000Z'), endedAtMs: Date.parse('2026-10-01T10:00:08.000Z') } };
    view.rerender(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [failed] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByRole('timer').textContent).toContain('Stopped after 5s');
  });
  it('keeps live activity visible and folds completed tool activity behind the familiar disclosure', async () => {
    const user = userEvent.setup();
    const chat = value();
    const tool = { kind: 'tool' as const, key: 'tool:read', name: 'read', label: 'Reading page', statusLabel: null, status: 'running' as const, detail: null, changedIds: [], lookAssetRefs: [], photoAttribution: null, subagents: [] };
    const running: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Make a hero', attachmentCount: 0, pending: false, phase: 'running', timing: null, outcome: null, review: null,
      items: [tool, { kind: 'text', key: 'text:1', text: 'I am building it.', streaming: true }],
    };
    const view = render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [running] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.queryByText('Activity')).toBeNull();
    const activeTool = screen.getByRole('group', { name: 'Reading page' });
    expect(activeTool.querySelector('summary')?.textContent).toBe('Reading page');
    expect(activeTool.className).toContain('text-title');
    expect(activeTool.className).toContain('text-app-label-muted');
    const doneTool = { ...tool, statusLabel: 'Done', status: 'completed' as const };
    const completed = { ...running, phase: 'completed' as const, items: [doneTool, running.items[1]!] };
    view.rerender(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [completed] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    const activity = screen.getByText('Activity').closest('details');
    expect(activity?.open).toBe(false);
    await user.click(screen.getByText('Activity'));
    expect(activity?.open).toBe(true);
    const done = within(activity!).getByRole('group', { name: 'Reading page (Done)' });
    expect(done.querySelector('summary')?.textContent).toBe('Reading page (Done)');
    expect(within(activity!).queryByText('Completed')).toBeNull();
  });
  it('keeps a short conversation at the top with the familiar activity rail and completion marker', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Create a landing page', attachmentCount: 2, pending: false, phase: 'completed', timing: null, outcome: null, review: null,
      items: [{ kind: 'text', key: 'text:1', text: 'The page is ready.', streaming: false }],
    };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    const log = screen.getByRole('log', { name: 'Agent conversation' });
    expect(log.className).not.toContain('flex-col-reverse');
    expect(log.querySelector('.activity-dot')).not.toBeNull();
    expect(within(log).getByText('2 attachments')).toBeTruthy();
    expect(within(log).getByRole('status', { name: 'Response complete' })).toBeTruthy();
    expect(log.querySelector('[data-agent-turn="t1"]')).not.toBeNull();
  });
  it('nests child cards in their spawn tool and opens the selected frame', async () => {
    const user = userEvent.setup();
    const chat = value();
    const child = { kind: 'child' as const, key: 'child:c1', label: 'Calm', statusLabel: 'Done', done: true, childSessionId: 'c1', frameId: 'variant-calm', brief: 'Calm layout', scoreLabel: 'Score: 7.5/10', items: [{ kind: 'text' as const, key: 'text:c1', text: 'Completed.', streaming: false }] };
    const turn: AgentChatContextValue['state']['turns'][number] = { turnId: 't1', userText: null, attachmentCount: 0, pending: false, phase: 'completed', timing: null, review: null, outcome: null, items: [{ kind: 'tool', key: 'spawn', name: 'spawn_agents', label: 'Subagents', statusLabel: 'Done', status: 'completed', detail: null, changedIds: [], lookAssetRefs: [], photoAttribution: null, subagents: [child] }] };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    const list = screen.getByRole('list', { name: 'Subagents' });
    const card = within(list).getByRole('group', { name: 'Calm (Done)' });
    expect(card.textContent).toContain('Calm layout');
    expect(card.textContent).toContain('Score: 7.5/10');
    expect(card.querySelector('summary')?.textContent).toContain('Calm (Done)');
    await user.click(within(card).getByRole('button', { name: 'Zoom to frame: Calm' }));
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
    const base = { kind: 'tool' as const, key: 'photo', name: 'place_image', photoAttribution: photo, label: 'Photo: Sunlit studio', statusLabel: 'Done', status: 'completed' as const, detail: null, changedIds: [], lookAssetRefs: [], subagents: [] };
    const turn: AgentChatContextValue['state']['turns'][number] = { turnId: 't1', userText: null, attachmentCount: 0, pending: false, phase: 'completed', timing: null, outcome: null, review: null, items: [base, { ...base, key: 'search', name: 'search_images', photoAttribution: null, label: 'Searching photos (Pexels)' }] };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    const credit = screen.getByRole('link', { name: photo.credit });
    expect(credit.getAttribute('href')).toBe(photo.pageUrl);
    expect(credit.getAttribute('target')).toBe('_blank');
    expect(credit.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.getByRole('link', { name: 'Pexels' }).getAttribute('href')).toBe('https://www.pexels.com/');
  });

  it('shows every photo credit from one edit', () => {
    const chat = value();
    const photoAttributions = [
      { credit: 'Photo by Ana on Pexels', pageUrl: 'https://www.pexels.com/photo/1/' },
      { credit: 'Photo by Bo on Pexels', pageUrl: 'https://www.pexels.com/photo/2/' },
    ];
    const item = { kind: 'tool' as const, key: 'edit', name: 'edit', photoAttribution: null, photoAttributions, label: 'Editing photos', statusLabel: 'Done', status: 'completed' as const, detail: null, changedIds: [], lookAssetRefs: [], subagents: [] };
    const turn: AgentChatContextValue['state']['turns'][number] = { turnId: 't1', userText: null, attachmentCount: 0, pending: false, phase: 'completed', timing: null, outcome: null, review: null, items: [item] };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    for (const photo of photoAttributions) expect(screen.getByRole('link', { name: photo.credit }).getAttribute('href')).toBe(photo.pageUrl);
  });

  it('does not turn an unrelated URL into a Pexels photo credit link', () => {
    const chat = value();
    const item = { kind: 'tool' as const, key: 'photo', name: 'place_image', photoAttribution: { credit: 'Photo by Someone', pageUrl: 'https://example.com/photo/1/' }, label: 'Photo: Test', statusLabel: 'Done', status: 'completed' as const, detail: null, changedIds: [], lookAssetRefs: [], subagents: [] };
    const turn: AgentChatContextValue['state']['turns'][number] = { turnId: 't1', userText: null, attachmentCount: 0, pending: false, phase: 'completed', timing: null, outcome: null, review: null, items: [item] };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.queryByRole('link', { name: item.photoAttribution.credit })).toBeNull();
  });
  it('keeps streamed text and tool status available to the live log', () => {
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Build a card', attachmentCount: 0, pending: false, phase: 'running', timing: null, outcome: null, review: null,
      items: [
        { kind: 'text', key: 'text:1', text: 'Working on the card', streaming: true },
        { kind: 'tool', key: 'tool:1', name: 'edit', photoAttribution: null, label: 'Editing: Card', statusLabel: null, status: 'running', detail: null, changedIds: [], lookAssetRefs: [], subagents: [] },
      ],
    };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    const log = screen.getByRole('log', { name: 'Agent conversation' });
    expect(log.getAttribute('aria-live')).toBe('polite');
    for (const text of ['Working on the card', 'Editing: Card']) {
      const node = within(log).getByText(text);
      expect(node.closest('[aria-busy="true"]')).toBeNull();
    }
  });

  it('renders a turn with a tool, nested child, review and look thumbnail', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Make a hero', attachmentCount: 0, pending: false, phase: 'completed', timing: null, outcome: null,
      items: [
        { kind: 'tool', key: 'tool:e', name: 'edit', photoAttribution: null, label: 'Editing: Hero · 2 layers', statusLabel: 'Done', status: 'completed', detail: 'Check: 1 warning', changedIds: ['hero'], lookAssetRefs: ['asset-1'], subagents: [] },
        { kind: 'child', key: 'child:c', label: 'Agent 1', statusLabel: 'Done', done: true, childSessionId: 'c', frameId: 'f1', brief: 'Build a card', scoreLabel: 'Score: 8/10', items: [{ kind: 'text', key: 'text:c', text: 'I added a card.', streaming: false }] },
      ],
      review: { lines: ['Design score: 7.5/10'], scores: [{ label: 'Hierarchy', score: 8 }], fixes: [{ target: 'Hero', fix: 'More air.' }] },
    };
    render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByText('Make a hero')).toBeTruthy();
    const tool = screen.getByRole('group', { name: 'Editing: Hero · 2 layers (Done)' });
    expect(within(tool).getByText('Check: 1 warning')).toBeTruthy();
    expect(screen.getByText('asset-1')).toBeTruthy();
    expect(screen.getByText('I added a card.')).toBeTruthy();
    expect(screen.getByText('Build a card')).toBeTruthy();
    expect(screen.getByText('Score: 8/10')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Zoom to frame: Agent 1' }));
    expect(actions.zoomToFrame).toHaveBeenCalledWith('f1');
    const review = screen.getByRole('region', { name: 'Design review' });
    expect(within(review).getByText('Design score: 7.5/10')).toBeTruthy();
    expect(within(review).getByText('Hero').parentElement?.textContent).toBe('Hero: More air.');
  });

  it('wires layer selection and only exposes undo for an undoable turn', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: null, attachmentCount: 0, pending: false, phase: 'completed', timing: null, outcome: null, review: null,
      items: [{ kind: 'tool', key: 'tool:e', name: 'edit', photoAttribution: null, label: 'Editing: Hero', statusLabel: 'Done', status: 'completed', detail: null, changedIds: ['hero'], lookAssetRefs: [], subagents: [] }],
    };
    const view = render(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] } }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.queryByRole('button', { name: 'Undo turn' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Select changed layers: Editing: Hero' }));
    expect(actions.selectLayers).toHaveBeenCalledWith(['hero']);
    view.rerender(<AgentChat.Provider value={{ ...chat, state: { ...chat.state, turns: [turn] }, meta: { ...chat.meta, undoableTurnIds: new Set(['t1']) } }}><AgentChat.Timeline /></AgentChat.Provider>);
    await user.click(screen.getByRole('button', { name: 'Undo turn' }));
    expect(actions.undoTurn).toHaveBeenCalledWith('t1');
  });

  it('shows a loading thumbnail and later its image', () => {
    const view = render(<AgentChat.LookThumbnail src={null} />);
    expect(screen.getByRole('img', { name: 'Design preview' }).getAttribute('aria-busy')).toBe('true');
    view.rerender(<AgentChat.LookThumbnail src='data:image/png;base64,iVBORw0KGgo=' />);
    expect((screen.getByRole('img', { name: 'Design preview' }) as HTMLImageElement).getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=');
  });

  it('offers retry only when the outcome belongs to the retryable turn', async () => {
    const user = userEvent.setup();
    const chat = value();
    const turn: AgentChatContextValue['state']['turns'][number] = {
      turnId: 't1', userText: 'Try again', attachmentCount: 0, pending: false, phase: 'failed', timing: null, items: [], review: null,
      outcome: { id: 'failed', severity: 'error', message: 'Model unavailable', action: 'retry-turn' },
    };
    const state = { ...chat.state, turns: [turn] };
    const view = render(<AgentChat.Provider value={{ ...chat, state }}><AgentChat.Timeline /></AgentChat.Provider>);
    expect(screen.getByText('Model unavailable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    view.rerender(<AgentChat.Provider value={{ ...chat, state, meta: { ...chat.meta, retryableTurnId: 't1' } }}><AgentChat.Timeline /></AgentChat.Provider>);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.retryTurn).toHaveBeenCalledWith('t1');
  });
});
