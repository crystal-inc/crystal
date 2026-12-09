import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  collectCargo,
  collectNpm,
  generateThirdPartyLicenses,
  renderNotices,
  spdxIdentifiers,
  withStandardTexts,
} from '../src/index';

const REPO = '/repo';

function cargoPackage(id: string, manifest: string, source: string | null) {
  return {
    id,
    name: id,
    version: '1.0.0',
    license: 'MIT',
    license_file: null,
    manifest_path: manifest,
    source,
    repository: null,
  };
}

const normal = [{ kind: null }];
const devOnly = [{ kind: 'dev' }];
const buildOnly = [{ kind: 'build' }];

describe('collectCargo', () => {
  it('ships normal dependencies only, without this repository’s own crates', () => {
    const metadata = {
      workspace_members: ['app'],
      packages: [
        cargoPackage('app', `${REPO}/apps/native/src-tauri/Cargo.toml`, null),
        cargoPackage(
          'render-core',
          `${REPO}/packages/render-core/Cargo.toml`,
          null,
        ),
        cargoPackage(
          'krilla',
          `${REPO}/packages/render-core/vendor/krilla/Cargo.toml`,
          null,
        ),
        cargoPackage(
          'serde',
          '/registry/serde/Cargo.toml',
          'registry+crates.io',
        ),
        cargoPackage(
          'proptest',
          '/registry/proptest/Cargo.toml',
          'registry+crates.io',
        ),
        cargoPackage('cc', '/registry/cc/Cargo.toml', 'registry+crates.io'),
        cargoPackage('itoa', '/registry/itoa/Cargo.toml', 'registry+crates.io'),
      ],
      resolve: {
        root: 'app',
        nodes: [
          {
            id: 'app',
            deps: [
              { pkg: 'render-core', dep_kinds: normal },
              { pkg: 'proptest', dep_kinds: devOnly },
              { pkg: 'cc', dep_kinds: buildOnly },
            ],
          },
          {
            id: 'render-core',
            deps: [
              { pkg: 'krilla', dep_kinds: normal },
              { pkg: 'serde', dep_kinds: [...devOnly, ...normal] },
            ],
          },
          { id: 'serde', deps: [{ pkg: 'itoa', dep_kinds: normal }] },
          { id: 'krilla', deps: [] },
          { id: 'proptest', deps: [] },
          { id: 'cc', deps: [] },
          { id: 'itoa', deps: [] },
        ],
      },
    };

    const names = collectCargo({
      metadata,
      repoRoot: REPO,
      readFiles: () => [],
    })
      .map((pkg) => pkg.name)
      .sort();

    expect(names).toEqual(['itoa', 'krilla', 'serde']);
  });
});

describe('collectNpm', () => {
  it('lists every installed version and fills a license stated only outside the manifest', () => {
    const packages = collectNpm({
      listing: {
        MIT: [
          {
            name: 'react',
            versions: ['19.2.4'],
            paths: ['/nm/react'],
            license: 'MIT',
          },
        ],
        Unknown: [
          {
            name: 'combine-errors',
            versions: ['3.0.3', '3.0.4'],
            paths: ['/nm/a', '/nm/b'],
            license: 'Unknown',
          },
        ],
      },
      readFiles: (directory) => [`text from ${directory}`],
    });

    expect(
      packages.map((pkg) => [pkg.name, pkg.version, pkg.license, pkg.texts]),
    ).toEqual([
      ['react', '19.2.4', 'MIT', ['text from /nm/react']],
      ['combine-errors', '3.0.3', 'MIT', ['text from /nm/a']],
      ['combine-errors', '3.0.4', 'MIT', ['text from /nm/b']],
    ]);
  });
});

describe('withStandardTexts', () => {
  it('uses the standard text of each declared license and reports what has none', () => {
    const standard: Record<string, string> = {
      MIT: 'MIT text',
      'Apache-2.0': 'Apache text',
    };
    const { packages, missing } = withStandardTexts(
      [
        {
          ecosystem: 'cargo',
          name: 'a',
          version: '1',
          license: 'MIT/Apache-2.0',
          texts: [],
        },
        {
          ecosystem: 'npm',
          name: 'b',
          version: '1',
          license: 'MIT',
          texts: ['own file'],
        },
        {
          ecosystem: 'npm',
          name: 'c',
          version: '1',
          license: 'WTFPL',
          texts: [],
        },
      ],
      (id) => standard[id],
    );

    expect(packages.map((pkg) => pkg.texts)).toEqual([
      ['MIT text', 'Apache text'],
      ['own file'],
      [],
    ]);
    expect(missing.map((pkg) => pkg.name)).toEqual(['c']);
  });

  it('reads identifiers out of compound expressions', () => {
    expect(spdxIdentifiers('(MIT OR Apache-2.0) AND Unicode-3.0')).toEqual([
      'MIT',
      'Apache-2.0',
      'Unicode-3.0',
    ]);
  });
});

describe('renderNotices', () => {
  it('prints a shared license text once, under every package that ships it', () => {
    const text = renderNotices([
      {
        ecosystem: 'npm',
        name: 'zeta',
        version: '2',
        license: 'MIT',
        source: 'https://z',
        texts: ['Same\r\ntext  '],
      },
      {
        ecosystem: 'cargo',
        name: 'alpha',
        version: '1',
        license: 'MIT',
        texts: ['Same\ntext'],
      },
      {
        ecosystem: 'npm',
        name: 'zeta',
        version: '2',
        license: 'MIT',
        texts: ['Same\ntext'],
      },
      {
        ecosystem: 'bundled',
        name: 'Skia',
        version: '',
        license: 'BSD-3-Clause',
        texts: ['Skia text'],
      },
    ]);

    expect(text.match(/Same\ntext/gu)).toHaveLength(1);
    expect(text).toContain('- alpha 1 (MIT)\n- zeta 2 (MIT) — https://z');
    expect(text.match(/- zeta 2/gu)).toHaveLength(1);
    expect(text).toContain('- Skia (BSD-3-Clause)');
  });
});

describe('generateThirdPartyLicenses', () => {
  it('reads what the application names and every shared bundled notice', () => {
    const own = mkdtempSync(join(tmpdir(), 'crystal-notices-'));
    writeFileSync(
      join(own, 'runtime.txt'),
      'Name: Runtime\nVersion: 1\nLicense: MIT\nSource: https://runtime\n\nRuntime text',
    );
    const calls: { command: string; args: readonly string[]; cwd: string }[] =
      [];
    const { text, missing } = generateThirdPartyLicenses({
      repoRoot: REPO,
      cargo: {
        manifestDirectory: 'packages/render-core',
        targets: ['wasm32-unknown-emscripten'],
      },
      pnpmFilters: ['web...'],
      noticeDirectories: [own],
      run: (command, args, cwd) => {
        calls.push({ command, args, cwd });
        return command === 'cargo'
          ? JSON.stringify({
              workspace_members: [],
              packages: [],
              resolve: { root: null, nodes: [] },
            })
          : '{}';
      },
    });

    expect(calls).toEqual([
      {
        command: 'cargo',
        args: expect.arrayContaining([
          '--filter-platform',
          'wasm32-unknown-emscripten',
        ]),
        cwd: `${REPO}/packages/render-core`,
      },
      {
        command: 'pnpm',
        args: expect.arrayContaining(['--filter', 'web...']),
        cwd: REPO,
      },
    ]);
    expect(text).toContain('- Runtime 1 (MIT) — https://runtime');
    expect(text).toContain('Runtime text');
    // Every committed notice parses into a named, licensed entry with its text.
    for (const name of ['Skia', 'FreeType', 'Emscripten', 'Inter']) {
      expect(text).toMatch(
        new RegExp(`^- ${name} .*\\(.+\\) — https://`, 'mu'),
      );
    }
    expect(missing).toEqual([]);
  });
});
