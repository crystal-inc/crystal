import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The notices file shipped inside Crystal.app (`Contents/Resources/THIRD_PARTY_LICENSES`).
 * It lists the third-party software the desktop app distributes, with each license text,
 * as their licenses require. Nothing in the UI shows it.
 *
 * Sources, all read from what this checkout would build:
 * - Rust crates reachable from the app's manifest for the macOS targets (render-core and the
 *   plugin host are path dependencies, so their crates are included), excluding dev- and
 *   build-only dependencies and this repository's own crates;
 * - npm packages the native frontend and the bundled MCP server depend on in production
 *   (`pnpm licenses list --prod`), workspace packages excluded by pnpm itself;
 * - C/C++ libraries compiled into the prebuilt Skia binaries, which no package manager
 *   reports: their texts are committed in `apps/native/third-party-notices/native/`.
 *
 * Packages sharing an identical license text are printed once under that text.
 */

export interface ThirdPartyPackage {
  readonly ecosystem: 'cargo' | 'npm' | 'native';
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly source?: string;
  /** License files found in the package, or the standard text for its declared license. */
  readonly texts: readonly string[];
}

const LICENSE_FILE =
  /^(licen[cs]e|copying|notice|unlicense|copyright)([-._].*)?$/iu;
const MAX_LICENSE_FILE_BYTES = 256 * 1024;
const MACOS_TARGETS = ['aarch64-apple-darwin', 'x86_64-apple-darwin'] as const;

export function readLicenseFiles(directory: string): string[] {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch {
    return [];
  }
  return names
    .filter((name) => LICENSE_FILE.test(name))
    .sort()
    .flatMap((name) => {
      const path = join(directory, name);
      try {
        const stat = statSync(path);
        if (!stat.isFile() || stat.size > MAX_LICENSE_FILE_BYTES) return [];
        const text = readFileSync(path, 'utf8').trim();
        return text ? [text] : [];
      } catch {
        return [];
      }
    });
}

/** SPDX identifiers named by an expression such as `MIT OR Apache-2.0`, in order. */
export function spdxIdentifiers(expression: string): string[] {
  return [
    ...new Set(
      expression
        .replace(/[()]/gu, ' ')
        .split(/\s+|\//u)
        .filter((token) => token && !/^(AND|OR|WITH)$/iu.test(token)),
    ),
  ];
}

interface CargoPackage {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly license: string | null;
  readonly license_file: string | null;
  readonly manifest_path: string;
  readonly source: string | null;
  readonly repository: string | null;
}

interface CargoMetadata {
  readonly packages: readonly CargoPackage[];
  readonly resolve: {
    readonly root: string | null;
    readonly nodes: readonly {
      readonly id: string;
      readonly deps: readonly {
        readonly pkg: string;
        readonly dep_kinds: readonly { readonly kind: string | null }[];
      }[];
    }[];
  };
  readonly workspace_members: readonly string[];
}

/** Packages reachable from the workspace members through normal (shipped) dependencies. */
export function cargoShippedPackages(metadata: CargoMetadata): CargoPackage[] {
  const nodes = new Map(metadata.resolve.nodes.map((node) => [node.id, node]));
  const packages = new Map(metadata.packages.map((pkg) => [pkg.id, pkg]));
  const seen = new Set<string>();
  const queue = [...metadata.workspace_members];
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const dep of nodes.get(id)?.deps ?? []) {
      if (dep.dep_kinds.some((kind) => kind.kind === null)) queue.push(dep.pkg);
    }
  }
  return [...seen].flatMap((id) => {
    const pkg = packages.get(id);
    return pkg ? [pkg] : [];
  });
}

/** A crate from this repository is Crystal's own code; a vendored copy of another project is not. */
export function isOwnCrate(pkg: CargoPackage, repoRoot: string): boolean {
  if (pkg.source !== null) return false;
  const path = resolve(pkg.manifest_path);
  return (
    path.startsWith(resolve(repoRoot) + sep) &&
    !path.includes(`${sep}vendor${sep}`)
  );
}

export function collectCargo(input: {
  readonly metadata: CargoMetadata;
  readonly repoRoot: string;
  readonly readFiles?: (directory: string) => string[];
}): ThirdPartyPackage[] {
  const readFiles = input.readFiles ?? readLicenseFiles;
  return cargoShippedPackages(input.metadata)
    .filter((pkg) => !isOwnCrate(pkg, input.repoRoot))
    .map((pkg) => {
      const directory = dirname(pkg.manifest_path);
      const texts = readFiles(directory);
      if (pkg.license_file) {
        try {
          const text = readFileSync(
            join(directory, pkg.license_file),
            'utf8',
          ).trim();
          if (text && !texts.includes(text)) texts.push(text);
        } catch {
          // A declared file that is missing falls back to the standard text below.
        }
      }
      return {
        ecosystem: 'cargo' as const,
        name: pkg.name,
        version: pkg.version,
        license:
          pkg.license ?? (pkg.license_file ? 'see license file' : 'unknown'),
        source: pkg.repository ?? `https://crates.io/crates/${pkg.name}`,
        texts,
      };
    });
}

/**
 * Packages whose manifest declares no license although the package states one elsewhere.
 * Each entry was checked by hand against the package itself.
 */
const DECLARED_ELSEWHERE: Readonly<Record<string, string>> = {
  // README "License: MIT"; package.json has no license field.
  'combine-errors': 'MIT',
};

interface PnpmLicenseEntry {
  readonly name: string;
  readonly versions: readonly string[];
  readonly paths: readonly string[];
  readonly license: string;
  readonly homepage?: string;
}

export function collectNpm(input: {
  readonly listing: Record<string, readonly PnpmLicenseEntry[]>;
  readonly readFiles?: (directory: string) => string[];
}): ThirdPartyPackage[] {
  const readFiles = input.readFiles ?? readLicenseFiles;
  return Object.values(input.listing).flatMap((entries) =>
    entries.flatMap((entry) =>
      entry.versions.map((version, index) => ({
        ecosystem: 'npm' as const,
        name: entry.name,
        version,
        license:
          entry.license === 'Unknown'
            ? (DECLARED_ELSEWHERE[entry.name] ?? entry.license)
            : entry.license,
        source: entry.homepage ?? `https://www.npmjs.com/package/${entry.name}`,
        texts: readFiles(entry.paths[index] ?? entry.paths[0] ?? ''),
      })),
    ),
  );
}

/**
 * Native libraries: one file per library in `third-party-notices/native/`, starting with a
 * header block (`Name:`, `Version:`, `License:`, `Source:`), a blank line, then the license
 * text.
 */
export function collectNative(directory: string): ThirdPartyPackage[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => name.endsWith('.txt'))
    .sort()
    .map((name) => {
      const raw = readFileSync(join(directory, name), 'utf8');
      const split = raw.indexOf('\n\n');
      const header: Record<string, string> = Object.fromEntries(
        raw
          .slice(0, split)
          .split('\n')
          .map((line) => {
            const colon = line.indexOf(':');
            return [line.slice(0, colon).trim(), line.slice(colon + 1).trim()];
          }),
      );
      return {
        ecosystem: 'native' as const,
        name: header.Name ?? name.replace(/\.txt$/u, ''),
        version: header.Version ?? '',
        license: header.License ?? 'see text',
        source: header.Source,
        texts: [raw.slice(split + 2).trim()],
      };
    });
}

/** Fills packages that ship no license file with the standard text of each declared license. */
export function withStandardTexts(
  packages: readonly ThirdPartyPackage[],
  standardText: (spdxId: string) => string | undefined,
): { packages: ThirdPartyPackage[]; missing: ThirdPartyPackage[] } {
  const missing: ThirdPartyPackage[] = [];
  const filled = packages.map((pkg) => {
    if (pkg.texts.length) return pkg;
    const texts = spdxIdentifiers(pkg.license).flatMap((id) => {
      const text = standardText(id);
      return text ? [text.trim()] : [];
    });
    if (!texts.length) missing.push(pkg);
    return { ...pkg, texts };
  });
  return { packages: filled, missing };
}

function normalize(text: string): string {
  return text
    .replace(/\r\n/gu, '\n')
    .replace(/[ \t]+$/gmu, '')
    .trim();
}

export function renderNotices(packages: readonly ThirdPartyPackage[]): string {
  const groups = new Map<string, ThirdPartyPackage[]>();
  const unique = new Map<string, ThirdPartyPackage>();
  for (const pkg of packages) {
    const key = `${pkg.ecosystem}:${pkg.name}@${pkg.version}`;
    if (!unique.has(key)) unique.set(key, pkg);
  }
  for (const pkg of unique.values()) {
    const key = pkg.texts.map(normalize).join('\n\n----\n\n');
    groups.set(key, [...(groups.get(key) ?? []), pkg]);
  }
  const ordered = [...groups.entries()].sort(([, a], [, b]) =>
    a[0]!.name.localeCompare(b[0]!.name),
  );
  const rule = '='.repeat(78);
  const blocks = ordered.map(([text, members]) => {
    const list = members
      .sort(
        (a, b) =>
          a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
      )
      .map(
        (pkg) =>
          `- ${pkg.name}${pkg.version ? ` ${pkg.version}` : ''} (${pkg.license})` +
          (pkg.source ? ` — ${pkg.source}` : ''),
      )
      .join('\n');
    return `${rule}\n${list}\n${rule}\n\n${text || 'No license text is distributed with these packages; see the source link.'}\n`;
  });
  return [
    'THIRD-PARTY SOFTWARE NOTICES',
    '',
    'Crystal includes the third-party software listed below. Each entry names the',
    'software, its version, its license and where its source code is available,',
    'followed by the license text it is distributed under.',
    '',
    ...blocks,
  ].join('\n');
}

export function generateThirdPartyLicenses(input: {
  readonly repoRoot: string;
  readonly run?: (
    command: string,
    args: readonly string[],
    cwd: string,
  ) => string;
}): { text: string; missing: ThirdPartyPackage[] } {
  const repoRoot = resolve(input.repoRoot);
  const run =
    input.run ??
    ((command, args, cwd) =>
      execFileSync(command, args, {
        cwd,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      }));
  const nativeRoot = join(repoRoot, 'apps', 'native');
  const noticesRoot = join(nativeRoot, 'third-party-notices');
  const metadata = JSON.parse(
    run(
      'cargo',
      [
        'metadata',
        '--format-version',
        '1',
        '--locked',
        ...MACOS_TARGETS.flatMap((target) => ['--filter-platform', target]),
      ],
      join(nativeRoot, 'src-tauri'),
    ),
  ) as CargoMetadata;
  const filters = ['native...', '@crystal/mcp...'];
  const listing = JSON.parse(
    run(
      'pnpm',
      [
        'licenses',
        'list',
        '--json',
        '--prod',
        ...filters.flatMap((f) => ['--filter', f]),
      ],
      repoRoot,
    ),
  ) as Record<string, PnpmLicenseEntry[]>;
  const standardText = (id: string) => {
    const path = join(noticesRoot, 'licenses', `${id}.txt`);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };
  const { packages, missing } = withStandardTexts(
    [
      ...collectNative(join(noticesRoot, 'native')),
      ...collectCargo({ metadata, repoRoot }),
      ...collectNpm({ listing }),
    ],
    standardText,
  );
  return { text: renderNotices(packages), missing };
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  const repoRoot = resolve(scriptPath, '..', '..', '..', '..', '..');
  const destination = join(
    repoRoot,
    'apps',
    'native',
    'src-tauri',
    'resources',
    'THIRD_PARTY_LICENSES',
  );
  const { text, missing } = generateThirdPartyLicenses({ repoRoot });
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, text);
  for (const pkg of missing) {
    console.warn(
      `[third-party-licenses] no license text for ${pkg.name} ${pkg.version} (${pkg.license})`,
    );
  }
  console.log(`[third-party-licenses] wrote ${destination}`);
}
