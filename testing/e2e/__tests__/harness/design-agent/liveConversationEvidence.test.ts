import assert from 'node:assert/strict';
import test from 'node:test';
import { isLiveConversationCompleted } from '../../../harness/design-agent/liveConversationEvidence.ts';

const completed = {
  timingLabel: 'Worked for 42s',
  stopAvailable: false,
  activeActivityCount: 0,
  alertCount: 0,
  noticeCount: 0,
  errorDiagnosticCount: 0,
  assistantFinalPresent: true,
};

test('completed child work cannot pass while its parent conversation is still working', () => {
  assert.equal(isLiveConversationCompleted(completed), true);
  assert.equal(
    isLiveConversationCompleted({
      ...completed,
      timingLabel: 'Working for 42s',
      stopAvailable: true,
    }),
    false,
  );
  assert.equal(
    isLiveConversationCompleted({ ...completed, stopAvailable: true }),
    false,
  );
  assert.equal(
    isLiveConversationCompleted({ ...completed, activeActivityCount: 1 }),
    false,
  );
  assert.equal(
    isLiveConversationCompleted({
      ...completed,
      assistantFinalPresent: false,
    }),
    false,
  );
});

test('stopped, unconfirmed and failed conversations never count as successful completion', () => {
  for (const state of [
    { ...completed, timingLabel: 'Stopped after 42s' },
    { ...completed, timingLabel: '' },
    { ...completed, alertCount: 1 },
    { ...completed, noticeCount: 1 },
    { ...completed, errorDiagnosticCount: 1 },
  ])
    assert.equal(isLiveConversationCompleted(state), false);
});
