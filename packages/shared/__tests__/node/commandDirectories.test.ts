import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commandDirectories } from '../../src/node/commandDirectories';

const homes: string[] = [];
function home() {
  const directory = mkdtempSync(join(tmpdir(), 'crystal-command-dirs-'));
  homes.push(directory);
  return directory;
}
const runOn = (platform: NodeJS.Platform) =>
  vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of homes.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('commandDirectories', () => {
  it('lists PATH first, then the Mac install folders, without duplicates', () => {
    runOn('darwin');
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

  it('lists the system and Snap folders on Linux, and no Mac ones', () => {
    runOn('linux');
    const root = home();

    const result = commandDirectories({ PATH: '/a' }, root);

    expect(result[0]).toBe('/a');
    expect(result).toEqual(
      expect.arrayContaining([
        '/usr/bin',
        '/snap/bin',
        join(root, '.local/share/pnpm'),
      ]),
    );
    expect(result).not.toContain('/opt/homebrew/bin');
    expect(result).not.toContain(join(root, 'Library/pnpm'));
  });
});
