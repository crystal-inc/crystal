import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = resolve(import.meta.dirname, '../../../..');
const BUNDLED = join(import.meta.dirname, '../notices/bundled');
// The lockfiles that resolve the Skia binaries the applications ship.
const SKIA_LOCKFILES = [
  'packages/render-core/Cargo.lock',
  'apps/native/src-tauri/Cargo.lock',
];

function lockedVersions(lockfile: string, name: string): string[] {
  const text = readFileSync(join(REPO, lockfile), 'utf8');
  return [
    ...text.matchAll(
      new RegExp(`^name = "${name}"\\nversion = "([^"]+)"$`, 'gm'),
    ),
  ].map((match) => match[1]!);
}

describe('bundled notices', () => {
  it('name the skia-bindings version every Cargo.lock resolves', () => {
    const locked = SKIA_LOCKFILES.map((lockfile) => ({
      lockfile,
      versions: lockedVersions(lockfile, 'skia-bindings'),
    }));
    const named = readdirSync(BUNDLED).flatMap((file) => {
      const version = /skia-bindings (\S+)/.exec(
        readFileSync(join(BUNDLED, file), 'utf8'),
      )?.[1];
      return version ? [{ file, version }] : [];
    });

    expect(named.length).toBeGreaterThan(0);
    for (const { lockfile, versions } of locked) {
      expect(versions, lockfile).toHaveLength(1);
      for (const { file, version } of named) {
        expect(version, `${file} against ${lockfile}`).toBe(versions[0]);
      }
    }
  });
});
