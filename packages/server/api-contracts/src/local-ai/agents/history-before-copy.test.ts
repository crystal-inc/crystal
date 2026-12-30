import { expect, it } from 'vitest';
import { agentContract } from '../../agent/contract';
import {
  AGENT_HISTORY_HEADER,
  AGENT_HISTORY_READS,
  historyBeforeCopyHeaders,
  isHistoryBeforeCopy,
} from './history-before-copy';

it('names only procedures the agent contract has', () => {
  expect(Object.keys(agentContract)).toEqual(
    expect.arrayContaining([...AGENT_HISTORY_READS]),
  );
});

it('is asked for and confirmed by the same header, and by nothing else', () => {
  expect(isHistoryBeforeCopy(new Headers(historyBeforeCopyHeaders))).toBe(true);
  expect(isHistoryBeforeCopy(new Headers())).toBe(false);
  expect(
    isHistoryBeforeCopy(new Headers({ [AGENT_HISTORY_HEADER]: 'later' })),
  ).toBe(false);
});
