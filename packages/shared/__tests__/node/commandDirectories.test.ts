import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commandDirectories } from '../../src/node/commandDirectories';

const homes: string[] = [];
function home() {
  const directory = mkdtempSync(join(tmpdir(), 'crystal-command-dirs-'));
  homes.push(directory);
  return directory;
}
afterEach(() => {
  for (const directory of homes.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('commandDirectories', () => {
  it('lists PATH first, then the Mac install folders, without duplicates', () => {
    const root = home();
    const nvm = join(root, '.nvm/versions/node/v22.1.0/bin');
    mkdirSync(join(root, '.nvm/versions/node/v22.1.0'), { recursive: true });

    const result = commandDirectories({ PATH: '/a:/b:/a' }, root);

    expect(result.slice(0, 2)).toEqual(['/a', '/b']);
    expect(result).toEqual(
      expect.arrayContaining([
        '/opt/homebrew/bin',
        join(root, '.local/share/pnpm'),
        join(root, '.yarn/bin'),
        nvm,
      ]),
    );
    expect(new Set(result).size).toBe(result.length);
  });
});
