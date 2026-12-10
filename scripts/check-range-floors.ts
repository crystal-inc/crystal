// Fails when a version range's floor sits below the version pnpm-lock.yaml
// locks for it, in a pnpm catalog or a workspace package's dependencies.
//
// A floor below the locked version lets a re-resolve move the package down:
// Dependabot re-resolves the lockfile with a release cooldown, and a range
// such as ^5.108.4 still allows 5.108.4 when 5.108.6 is locked but too new.
// A locked version above the floor is intentional, so the floor follows it.
// Dependabot raises floors on its own bumps (versioning-strategy: increase);
// this check catches hand edits and hand-regenerated lockfiles.
//
// It reads the lockfile only. `pnpm install --frozen-lockfile` already fails
// when the lockfile's specifiers disagree with the manifests, and the lockfile
// also covers workspace packages that are absent from a checkout (the private
// server submodule).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface LockedRange {
  /** `catalog <name>` or `<importer path> <dependency section>`. */
  readonly location: string;
  readonly name: string;
  readonly specifier: string;
  readonly version: string;
}

type Version = readonly [number, number, number];

const DEPENDENCY_SECTIONS = new Set([
  'dependencies',
  'devDependencies',
  'optionalDependencies',
]);

// `^1.2.3`, `~1.2`, `>=1`, `1.2.3`: a single range with one floor. Unions,
// upper bounds, prereleases, tags and protocols (catalog:, workspace:, npm:,
// link:, file:, git URLs) are left alone.
const SIMPLE_RANGE = /^(\^|~|>=)?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/;
const LOCKED_VERSION = /^(\d+)\.(\d+)\.(\d+)/;

// Floors that may stay below the locked version, as `<location> <name>`.
const ALLOWED_LOW_FLOORS = new Set([
  // crystal-server's own lockfile locks 1.60.0, matching @repo/web-capture's
  // exact pin at the crystal commit the server pins; this workspace locks
  // 1.65.2. Removed by the crystal-server change that moves its crystal pointer
  // and raises the floor to ^1.65.2.
  'apps/server dependencies playwright',
]);

function unquote(key: string): string {
  return key.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
}

/** Reads the catalogs and importers sections of a pnpm v9 lockfile. */
export function readLockedRanges(lockfile: string): LockedRange[] {
  const ranges: LockedRange[] = [];
  // The lockfile document follows the package-manager document after `---`.
  const lines = lockfile.split('\n');
  let section: 'catalogs' | 'importers' | undefined;
  let group = '';
  let subgroup = '';
  let name = '';
  let specifier: string | undefined;

  for (const line of lines) {
    if (line === '---') {
      section = undefined;
      continue;
    }
    const match = /^( *)([^ :][^:]*):(?: (.*))?$/.exec(line);
    if (!match) continue;
    const indent = match[1]!.length;
    const key = unquote(match[2]!.trim());
    const value = match[3]?.trim();

    if (indent === 0) {
      section = key === 'catalogs' || key === 'importers' ? key : undefined;
      continue;
    }
    if (!section) continue;

    // catalogs: <catalog>(2) / <name>(4) / specifier|version(6)
    // importers: <path>(2) / <section>(4) / <name>(6) / specifier|version(8)
    const nameIndent = section === 'catalogs' ? 4 : 6;
    if (indent === 2) {
      group = key;
      subgroup = '';
    } else if (indent === 4 && section === 'importers') {
      subgroup = key;
    } else if (indent === nameIndent) {
      name = key;
      specifier = undefined;
    } else if (indent === nameIndent + 2 && value !== undefined) {
      if (key === 'specifier') specifier = unquote(value);
      if (key === 'version' && specifier !== undefined) {
        if (section === 'importers' && !DEPENDENCY_SECTIONS.has(subgroup)) {
          continue;
        }
        ranges.push({
          location:
            section === 'catalogs'
              ? `catalog ${group}`
              : `${group} ${subgroup}`,
          name,
          specifier,
          version: unquote(value),
        });
      }
    }
  }
  return ranges;
}

function compare(left: Version, right: Version): number {
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

/** The ranges whose floor is below the version locked for them. */
export function findLowFloors(ranges: readonly LockedRange[]): LockedRange[] {
  return ranges.filter((range) => {
    if (ALLOWED_LOW_FLOORS.has(`${range.location} ${range.name}`)) return false;
    const floor = SIMPLE_RANGE.exec(range.specifier);
    const locked = LOCKED_VERSION.exec(range.version);
    if (!floor || !locked) return false;
    const floorVersion: Version = [
      Number(floor[2]),
      Number(floor[3] ?? 0),
      Number(floor[4] ?? 0),
    ];
    const lockedVersion: Version = [
      Number(locked[1]),
      Number(locked[2]),
      Number(locked[3]),
    ];
    return compare(floorVersion, lockedVersion) < 0;
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const root = resolve(import.meta.dirname, '..');
  const lockfile = readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8');
  const lowFloors = findLowFloors(readLockedRanges(lockfile));
  if (lowFloors.length > 0) {
    process.stdout.write(
      `${lowFloors
        .map(
          (range) =>
            `${range.location}: ${range.name} ${range.specifier} is below the locked ${range.version.replace(/\(.*$/, '')}; raise the floor to it`,
        )
        .join('\n')}\n`,
    );
    process.exitCode = 1;
  }
}
