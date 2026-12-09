import assert from 'node:assert/strict';

import { writeEmbeddedSessionMarker } from './sessionMarker.ts';

describe('controlled Embedded orchestration failure', () => {
  it('starts a real application session before failing intentionally', () => {
    assert.ok(browser.sessionId, 'Embedded session did not start');
    writeEmbeddedSessionMarker();
    assert.fail('controlled Embedded fixture failure');
  });
});
