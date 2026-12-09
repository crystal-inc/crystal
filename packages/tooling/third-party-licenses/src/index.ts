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
 * The notices file an application ships: the third-party software it distributes, with each
 * license text, as their licenses require. An application names what it distributes
 * (`ThirdPartyLicensesInput`); sources, all read from what this checkout would build:
 * - Rust crates reachable from its Cargo manifest for its targets, excluding dev- and
 *   build-only dependencies and this repository's own crates;
 * - npm packages it depends on in production (`pnpm licenses list --prod`), workspace
 *   packages excluded by pnpm itself;
 * - software no package manager reports, one committed text each: `notices/bundled/`
 *   (shared by every application) and the application's own notice directories.
 *
 * Packages sharing an identical license text are printed once under that text.
 */

export interface ThirdPartyPackage {
  readonly ecosystem: 'cargo' | 'npm' | 'bundled';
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
const NOTICES_ROOT = resolve(
  fileURLToPath(import.meta.url),
  '..',
  '..',
  'notices',
);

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
 * Bundled software: one file per library in a notices directory, starting with a
 * header block (`Name:`, `Version:`, `License:`, `Source:`), a blank line, then the license
 * text.
 */
export function collectBundled(directory: string): ThirdPartyPackage[] {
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
        ecosystem: 'bundled' as const,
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

/** What one application distributes, as named by that application. */
export interface ThirdPartyLicensesInput {
  readonly repoRoot: string;
  /** The Cargo manifest directory whose crates the application ships, and for which targets. */
  readonly cargo: {
    readonly manifestDirectory: string;
    readonly targets: readonly string[];
  };
  /** `pnpm --filter` selectors of the packages it ships, e.g. `web...`. */
  readonly pnpmFilters: readonly string[];
  /** Its own notice directories, read beside the shared `notices/bundled/`. */
  readonly noticeDirectories?: readonly string[];
  readonly run?: (
    command: string,
    args: readonly string[],
    cwd: string,
  ) => string;
}

export function generateThirdPartyLicenses(input: ThirdPartyLicensesInput): {
  text: string;
  missing: ThirdPartyPackage[];
} {
  const repoRoot = resolve(input.repoRoot);
  const run =
    input.run ??
    ((command, args, cwd) =>
      execFileSync(command, args, {
        cwd,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      }));
  const metadata = JSON.parse(
    run(
      'cargo',
      [
        'metadata',
        '--format-version',
        '1',
        '--locked',
        ...input.cargo.targets.flatMap((target) => [
          '--filter-platform',
          target,
        ]),
      ],
      resolve(repoRoot, input.cargo.manifestDirectory),
    ),
  ) as CargoMetadata;
  const listing = JSON.parse(
    run(
      'pnpm',
      [
        'licenses',
        'list',
        '--json',
        '--prod',
        ...input.pnpmFilters.flatMap((f) => ['--filter', f]),
      ],
      repoRoot,
    ),
  ) as Record<string, PnpmLicenseEntry[]>;
  const standardText = (id: string) => {
    const path = join(NOTICES_ROOT, 'licenses', `${id}.txt`);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };
  const { packages, missing } = withStandardTexts(
    [
      ...[
        join(NOTICES_ROOT, 'bundled'),
        ...(input.noticeDirectories ?? []).map((directory) =>
          resolve(repoRoot, directory),
        ),
      ].flatMap(collectBundled),
      ...collectCargo({ metadata, repoRoot }),
      ...collectNpm({ listing }),
    ],
    standardText,
  );
  return { text: renderNotices(packages), missing };
}

/**
 * Generate an application's notices into `destination` (relative to the repository root)
 * and name every package still without a license text.
 */
export function writeThirdPartyLicenses(
  input: ThirdPartyLicensesInput & { readonly destination: string },
): void {
  const destination = resolve(input.repoRoot, input.destination);
  const { text, missing } = generateThirdPartyLicenses(input);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, text);
  for (const pkg of missing) {
    console.warn(
      `[third-party-licenses] no license text for ${pkg.name} ${pkg.version} (${pkg.license})`,
    );
  }
  console.log(`[third-party-licenses] wrote ${destination}`);
}
