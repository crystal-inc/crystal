import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import { transformContractManifest } from './manifest.ts';

export interface TransformContractCheckOptions {
  readonly repositoryRoot: string;
}

type UnknownRecord = Record<string, unknown>;

const ENTRY_FIELDS = new Set([
  'decisionSource',
  'id',
  'inputs',
  'outputs',
  'provenance',
]);
const FIXTURE_TARGET_FIELDS = new Set(['kind', 'path']);
const SLICE_TARGET_FIELDS = new Set(['endLine', 'kind', 'path', 'startLine']);

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function protectedPath(entry: UnknownRecord): string {
  for (const field of ['inputs', 'outputs'] as const) {
    const targets = entry[field];
    if (!Array.isArray(targets)) continue;
    for (const target of targets) {
      if (isRecord(target) && typeof target.path === 'string') {
        return target.path;
      }
    }
  }
  return '<manifest>';
}

function diagnostic(
  entry: UnknownRecord,
  message: string,
  path = protectedPath(entry),
): string {
  const id =
    typeof entry.id === 'string' && entry.id.trim().length > 0
      ? entry.id
      : '<unknown>';
  return `${id} [${path}]: ${message}`;
}

function trackedPaths(repositoryRoot: string): ReadonlySet<string> {
  return new Set(
    execFileSync('git', ['ls-files', '-z'], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    })
      .split('\0')
      .filter(Boolean),
  );
}

function validatedTargets(
  entry: UnknownRecord,
  diagnostics: string[],
): readonly UnknownRecord[] {
  const result: UnknownRecord[] = [];

  for (const field of ['inputs', 'outputs'] as const) {
    const values = entry[field];
    if (!Array.isArray(values) || values.length === 0) {
      diagnostics.push(diagnostic(entry, `${field} must be a non-empty array`));
      continue;
    }

    for (const value of values) {
      if (!isRecord(value)) {
        diagnostics.push(diagnostic(entry, 'target must be an object'));
        continue;
      }
      const path =
        typeof value.path === 'string' && value.path.length > 0
          ? value.path
          : protectedPath(entry);
      if (value.kind !== 'fixture' && value.kind !== 'slice') {
        diagnostics.push(
          diagnostic(
            entry,
            `target kind ${JSON.stringify(value.kind)} is not allowed`,
            path,
          ),
        );
        continue;
      }

      const allowedFields =
        value.kind === 'fixture' ? FIXTURE_TARGET_FIELDS : SLICE_TARGET_FIELDS;
      for (const targetField of Object.keys(value).sort()) {
        if (!allowedFields.has(targetField)) {
          diagnostics.push(
            diagnostic(
              entry,
              `unsupported ${value.kind} target field ${JSON.stringify(targetField)}`,
              path,
            ),
          );
        }
      }
      if (typeof value.path !== 'string' || value.path.length === 0) {
        diagnostics.push(
          diagnostic(entry, 'target path must be a non-empty string', path),
        );
        continue;
      }
      if (
        value.kind === 'slice' &&
        (!Number.isInteger(value.startLine) || !Number.isInteger(value.endLine))
      ) {
        diagnostics.push(
          diagnostic(
            entry,
            'slice bounds must be integer line numbers',
            value.path,
          ),
        );
        continue;
      }
      result.push(value);
    }
  }

  return result;
}

function lineCount(path: string): number {
  const content = readFileSync(path, 'utf8');
  if (content.length === 0) return 0;
  const count = content.split('\n').length;
  return content.endsWith('\n') ? count - 1 : count;
}

function isRegularFileInsideRepository(
  repositoryRealPath: string,
  targetPath: string,
): boolean {
  try {
    const metadata = lstatSync(targetPath);
    if (!metadata.isFile() || metadata.isSymbolicLink()) return false;
    const targetRealPath = realpathSync(targetPath);
    const fromRepository = relative(repositoryRealPath, targetRealPath);
    return (
      fromRepository === '' ||
      (!isAbsolute(fromRepository) &&
        fromRepository !== '..' &&
        !fromRepository.startsWith(`..${sep}`))
    );
  } catch {
    return false;
  }
}

export function checkTransformContractManifest(
  manifest: unknown,
  options: TransformContractCheckOptions,
): readonly string[] {
  const diagnostics: string[] = [];
  if (!Array.isArray(manifest)) {
    return ['<unknown> [<manifest>]: manifest must be an array'];
  }
  const idPaths = new Map<string, string>();
  const tracked = trackedPaths(options.repositoryRoot);
  const repositoryRealPath = realpathSync(options.repositoryRoot);

  for (const value of manifest) {
    if (!isRecord(value)) {
      diagnostics.push(
        '<unknown> [<manifest>]: manifest entry must be an object',
      );
      continue;
    }
    for (const field of Object.keys(value).sort()) {
      if (!ENTRY_FIELDS.has(field)) {
        diagnostics.push(
          diagnostic(value, `unsupported entry field ${JSON.stringify(field)}`),
        );
      }
    }
    if (typeof value.id !== 'string' || value.id.trim().length === 0) {
      diagnostics.push(diagnostic(value, 'id must be a non-empty string'));
    } else {
      const firstPath = idPaths.get(value.id);
      if (firstPath === undefined) {
        idPaths.set(value.id, protectedPath(value));
      } else {
        diagnostics.push(
          diagnostic(
            value,
            `duplicate stable ID; first declared at ${firstPath}`,
          ),
        );
      }
    }
    if (
      value.provenance !== 'measured' &&
      value.provenance !== 'owner-decided'
    ) {
      diagnostics.push(
        diagnostic(
          value,
          `provenance ${JSON.stringify(value.provenance)} is not allowed; expected "measured" or "owner-decided"`,
        ),
      );
    }
    if (
      typeof value.decisionSource !== 'string' ||
      value.decisionSource.trim().length === 0
    ) {
      diagnostics.push(
        diagnostic(value, 'decisionSource must be a non-empty string'),
      );
    }
    for (const target of validatedTargets(value, diagnostics)) {
      const targetPath = target.path as string;
      const isTracked = tracked.has(targetPath);
      if (!isTracked) {
        diagnostics.push(
          diagnostic(value, 'target is not tracked by git', targetPath),
        );
        continue;
      }
      const absoluteTargetPath = resolve(options.repositoryRoot, targetPath);
      if (
        !isRegularFileInsideRepository(repositoryRealPath, absoluteTargetPath)
      ) {
        diagnostics.push(
          diagnostic(
            value,
            'target must be a regular file inside repository',
            targetPath,
          ),
        );
        continue;
      }
      if (
        target.kind === 'slice' &&
        typeof target.startLine === 'number' &&
        typeof target.endLine === 'number'
      ) {
        const lines = lineCount(absoluteTargetPath);
        if (
          !Number.isInteger(target.startLine) ||
          !Number.isInteger(target.endLine) ||
          target.startLine < 1 ||
          target.endLine < target.startLine ||
          target.endLine > lines
        ) {
          diagnostics.push(
            diagnostic(
              value,
              `slice range ${target.startLine}-${target.endLine} is invalid for a ${lines}-line file`,
              targetPath,
            ),
          );
        }
      }
    }
  }

  return diagnostics;
}

export function main(repositoryRoot = process.cwd()): number {
  const diagnostics = checkTransformContractManifest(
    transformContractManifest,
    { repositoryRoot },
  );
  if (diagnostics.length === 0) return 0;
  process.stderr.write(`${diagnostics.join('\n')}\n`);
  return 1;
}

if (require.main === module) {
  process.exitCode = main();
}
