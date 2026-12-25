import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installClientHost, type ClientHost } from '@/platform';
import {
  AGENT_WORK_LINGER_MS,
  beginAgentWork,
  noteAgentWork,
} from '@/shared/agent-work/agentWork';

const release = vi.fn();
const holdBackgroundWork = vi.fn(() => release);
let uninstall: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  uninstall = installClientHost({
    holdBackgroundWork,
  } as Partial<ClientHost> as ClientHost);
});

afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  uninstall();
});

it('holds through a call of any length and gives back a while after it', () => {
  const end = beginAgentWork();
  vi.advanceTimersByTime(AGENT_WORK_LINGER_MS * 3);
  expect(holdBackgroundWork).toHaveBeenCalledOnce();
  expect(release).not.toHaveBeenCalled();

  end();
  vi.advanceTimersByTime(AGENT_WORK_LINGER_MS - 1);
  expect(release).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(release).toHaveBeenCalledOnce();
});

it('keeps one hold across overlapping calls and the pauses between them', () => {
  const first = beginAgentWork();
  const second = beginAgentWork();
  first();
  first();
  vi.advanceTimersByTime(AGENT_WORK_LINGER_MS * 2);
  expect(release).not.toHaveBeenCalled();

  second();
  vi.advanceTimersByTime(AGENT_WORK_LINGER_MS - 1);
  noteAgentWork();
  vi.advanceTimersByTime(AGENT_WORK_LINGER_MS - 1);
  expect(release).not.toHaveBeenCalled();
  expect(holdBackgroundWork).toHaveBeenCalledOnce();
});

it('holds again when an agent returns after the energy saving came back', () => {
  noteAgentWork();
  vi.advanceTimersByTime(AGENT_WORK_LINGER_MS);
  expect(release).toHaveBeenCalledOnce();
  noteAgentWork();
  expect(holdBackgroundWork).toHaveBeenCalledTimes(2);
});

it('does nothing on a host without the capability', () => {
  uninstall();
  uninstall = installClientHost({} as ClientHost);
  beginAgentWork()();
  expect(vi.getTimerCount()).toBe(0);
});
