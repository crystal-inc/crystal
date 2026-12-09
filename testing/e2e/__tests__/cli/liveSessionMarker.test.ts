import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  EMBEDDED_SESSION_MARKER_CONTENT,
  EMBEDDED_SESSION_MARKER_ENV,
  writeEmbeddedSessionMarker,
} from '../fixtures/live/sessionMarker.ts';

test('the live Embedded fixture writes its proof only through the test marker channel', () => {
  const directory = mkdtempSync(
    resolve(tmpdir(), 'crystal-live-session-marker-'),
  );
  const markerPath = resolve(directory, 'embedded-started');

  try {
    writeEmbeddedSessionMarker({
      [EMBEDDED_SESSION_MARKER_ENV]: markerPath,
    });

    assert.equal(
      readFileSync(markerPath, 'utf8'),
      EMBEDDED_SESSION_MARKER_CONTENT,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the live Embedded fixture requires an explicit test marker path', () => {
  assert.throws(
    () => writeEmbeddedSessionMarker({}),
    new RegExp(EMBEDDED_SESSION_MARKER_ENV),
  );
});
