import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const nativeRoot = process.cwd();
const rustCompositionRoot = readFileSync(
  join(nativeRoot, 'src-tauri/src/lib.rs'),
  'utf8',
);
const nativeHost = readFileSync(
  join(nativeRoot, 'src/host/createNativeHost.ts'),
  'utf8',
);
const adapter = readFileSync(
  join(nativeRoot, 'src/host/profileRecording.ts'),
  'utf8',
);

describe('native debug profile recording boundary', () => {
  it('compiles and registers the Tauri plugin only in debug builds', () => {
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*mod profile_writer;/,
    );
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*let builder = builder\.plugin\(profile_writer::init\(\)\);/,
    );
    expect(
      rustCompositionRoot.match(/\.plugin\(profile_writer::init\(\)\)/g),
    ).toHaveLength(1);
  });

  it('adds the host capability only behind the direct Vite DEV gate', () => {
    expect(nativeHost).toContain('...(import.meta.env.DEV');
    expect(nativeHost).toContain(
      'profileRecording: createNativeProfileRecordingHost',
    );
  });

  it('exposes session operations without accepting a filesystem path', () => {
    expect(adapter).toContain('append(sessionId, ndjson)');
    expect(adapter).toContain('finish(sessionId, stop)');
    expect(adapter).not.toMatch(/(?:begin|append|finish)\([^)]*\bpath\b/);
  });
});
