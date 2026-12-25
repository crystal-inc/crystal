import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Where CLIs land on a Mac. A GUI app is not given the terminal's PATH, so the usual install
 * locations are looked in by name, beside whatever PATH this process has. `PATH` entries come
 * first, in order; a folder listed twice is kept once.
 */
export function commandDirectories(
  environment: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): readonly string[] {
  const managed = (root: string, inner = 'bin') => {
    try {
      return readdirSync(root).map((version) => join(root, version, inner));
    } catch {
      return [];
    }
  };
  return [
    ...new Set([
      ...(environment.PATH ?? '').split(':').filter(Boolean),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      join(home, '.local/bin'),
      join(home, 'bin'),
      join(home, '.claude/local'),
      join(home, '.npm-global/bin'),
      join(home, '.bun/bin'),
      join(home, '.volta/bin'),
      join(home, '.cargo/bin'),
      join(home, '.deno/bin'),
      join(home, 'Library/pnpm'),
      join(home, '.local/share/pnpm'),
      join(home, '.yarn/bin'),
      join(home, '.asdf/shims'),
      join(home, '.local/share/mise/shims'),
      join(home, '.opencode/bin'),
      join(home, '.kimi-code/bin'),
      join(home, '.grok/bin'),
      ...managed(join(home, '.nvm/versions/node')),
      // Without shims, mise and asdf leave each tool's commands in its version's own folder,
      // the npm globals of a Node they manage included.
      ...managed(join(home, '.local/share/mise/installs'), '').flatMap((tool) =>
        managed(tool),
      ),
      ...managed(join(home, '.asdf/installs/nodejs')),
      ...managed(
        join(home, '.local/share/fnm/node-versions'),
        'installation/bin',
      ),
      ...managed(
        join(home, 'Library/Application Support/fnm/node-versions'),
        'installation/bin',
      ),
    ]),
  ];
}
