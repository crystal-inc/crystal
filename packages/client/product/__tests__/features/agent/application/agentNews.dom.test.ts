import { beforeEach, expect, it, vi } from 'vitest';
import type { AgentSessionSummary, AgentTurnStatus } from '@repo/api-contracts';
import { createAgentNews } from '@/features/agent/application/agentNews';
import { appShellStorage } from '@/shared/app-shell/storage/appShellStorage';

beforeEach(() => localStorage.clear());

const chat = (
  status: AgentTurnStatus,
  turnId = 'turn',
  sessionId = 'chat',
): AgentSessionSummary => ({
  sessionId,
  documentId: 'landing',
  model: { id: 'device:claude-code:sonnet', executionLocation: 'device' },
  title: null,
  lastTurn: { turnId, status },
  createdAt: '2026-10-30T10:00:00.000Z',
});
/** The list as it reads after `chats` were just listed. */
const list = (
  news: ReturnType<typeof createAgentNews>,
  one: AgentSessionSummary,
) => {
  news.noteChats([one]);
  return { chat: news.getSnapshot()(one), file: news.inFile(one) };
};

it('a turn that ended before anybody followed it is no news', () => {
  const news = createAgentNews();
  expect(list(news, chat('completed')).chat).toBeNull();
  expect(list(news, chat('failed')).chat).toBeNull();
});

it('the end of a followed turn is news until the chat was on screen', () => {
  const news = createAgentNews();
  expect(list(news, chat('running')).chat).toBe('working');
  expect(list(news, chat('completed'))).toEqual({ chat: 'done', file: 'done' });
  // Read again: still not seen.
  expect(list(news, chat('completed')).chat).toBe('done');
  const leave = news.view('chat');
  expect(news.getSnapshot()(chat('completed'))).toBeNull();
  leave();
  expect(list(news, chat('completed'))).toEqual({ chat: null, file: null });
});

it('a turn as quick as its message is news too', () => {
  const news = createAgentNews();
  news.follow('chat', 'turn');
  expect(list(news, chat('failed')).chat).toBe('failed');
});

it.each([
  ['before', true],
  ['only after', false],
])(
  'a message that waited behind another turn is news when it ends, %s a list had it',
  (_, listed) => {
    const news = createAgentNews();
    news.follow('chat', 'first');
    news.follow('chat', 'second');
    // The list still has the turn the second message waits behind.
    expect(list(news, chat('running', 'first')).chat).toBe('working');
    if (listed) {
      expect(list(news, chat('completed', 'first')).chat).toBe('done');
      expect(list(news, chat('running', 'second')).chat).toBe('working');
    }
    expect(list(news, chat('failed', 'second'))).toEqual({
      chat: 'failed',
      file: 'failed',
    });
  },
);

it('a message queued on screen is news when it ends after the chat was left', () => {
  const news = createAgentNews();
  const leave = news.view('chat');
  news.noteChats([chat('running', 'first')]);
  news.follow('chat', 'second');
  news.noteChats([chat('completed', 'first')]);
  leave();
  expect(list(news, chat('completed', 'second')).chat).toBe('done');
});

it('a chat left while it works is news when it ends', () => {
  const news = createAgentNews();
  const leave = news.view('chat');
  news.noteChats([chat('running')]);
  leave();
  expect(list(news, chat('completed')).chat).toBe('done');
});

it('an end the chat showed is no news to a list that learns it late', () => {
  const news = createAgentNews();
  const leave = news.view('chat', () => 'turn');
  news.noteChats([chat('running')]);
  leave();
  // This list was asked for before the turn ended.
  expect(list(news, chat('running')).chat).toBe('working');
  expect(list(news, chat('completed'))).toEqual({ chat: null, file: null });
  // The next turn is news again.
  news.noteChats([chat('running', 'next')]);
  expect(list(news, chat('completed', 'next')).chat).toBe('done');
});

it('opening the file is enough for the list of files, not for the chat', () => {
  const news = createAgentNews();
  news.noteChats([chat('running')]);
  news.noteChats([chat('completed')]);
  news.seeInFile([chat('completed')]);
  expect(list(news, chat('completed'))).toEqual({ chat: 'done', file: null });
});

it('a turn the person stopped is no news', () => {
  const news = createAgentNews();
  news.noteChats([chat('running')]);
  expect(list(news, chat('cancelled')).chat).toBeNull();
});

it('a question calls until it is seen, and the next one calls again', () => {
  const news = createAgentNews();
  const running = chat('running');
  const status = () => news.getSnapshot()(running);
  news.noteChats([running]);
  news.noteQuestions('chat', ['first']);
  expect(status()).toBe('needs-you');
  news.view('chat')();
  expect(status()).toBeNull();
  expect(news.inFile(running)).toBeNull();
  news.noteQuestions('chat', ['first', 'second']);
  expect(status()).toBe('needs-you');
  news.noteQuestions('chat', []);
  expect(status()).toBe('working');
});

it('a question asked on screen is seen as it comes', () => {
  const news = createAgentNews();
  news.noteChats([chat('running')]);
  const leave = news.view('chat');
  news.noteQuestions('chat', ['first']);
  leave();
  expect(news.getSnapshot()(chat('running'))).toBeNull();
});

it('tells its readers only what changed, with another reader each time', () => {
  const news = createAgentNews();
  const listener = vi.fn();
  const unsubscribe = news.subscribe(listener);
  const before = news.getSnapshot();
  news.noteChats([chat('running')]);
  news.noteChats([chat('running')]);
  news.noteQuestions('chat', []);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(news.getSnapshot()).not.toBe(before);
  unsubscribe();
  news.noteChats([chat('completed')]);
  expect(listener).toHaveBeenCalledTimes(1);
});

it('remembers across restarts what was not seen, for each account', () => {
  createAgentNews('person').noteChats([chat('running')]);
  expect(list(createAgentNews('somebody else'), chat('completed')).chat).toBe(
    null,
  );
  expect(list(createAgentNews('person'), chat('completed')).chat).toBe('done');
  expect(list(createAgentNews('person'), chat('completed')).chat).toBe('done');
});

it('keeps nothing of a chat with nothing to say', () => {
  const news = createAgentNews('person');
  news.noteChats([chat('running')]);
  news.view('chat')();
  news.noteChats([chat('completed')]);
  news.view('chat')();
  news.noteChats([chat('completed')]);
  expect(appShellStorage.get('agent-news:person', null)).toEqual({});
  // Nor of a turn another one followed.
  news.noteChats([chat('running', 'second')]);
  news.noteChats([chat('completed', 'second')]);
  news.noteChats([chat('running', 'third')]);
  news.noteChats([chat('cancelled', 'third')]);
  expect(appShellStorage.get('agent-news:person', null)).toEqual({});
});

it.each([
  ['text that is not JSON', () => localStorage.setItem(raw, '{')],
  ['another shape', () => appShellStorage.set(name, ['turn'])],
  ['a turn of a newer version', () => appShellStorage.set(name, { turn: 1 })],
])('reads what it cannot understand as no news: %s', (_, store) => {
  store();
  const news = createAgentNews('person');
  expect(list(news, chat('completed')).chat).toBeNull();
});
const name = 'agent-news:person';
const raw = `app-shell:${name}`;
