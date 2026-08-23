import { readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  decodeTraceFixture,
  TRACE_V2_ROUND_TRIP_EXPECTED,
  TRACE_V2_ROUND_TRIP_FIXTURE,
} from '../../../src/render-core/trace/generated/profilerTraceV2';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../../../..');
const schemaPath = join(
  repoRoot,
  'packages/render-core/schema/profiler-trace-v2.json',
);
const generatedPaths = [
  join(
    repoRoot,
    'packages/renderer/src/render-core/trace/generated/profilerTraceV2.ts',
  ),
  join(
    repoRoot,
    'packages/render-core/src/trace/generated_schema_v2.rs',
  ),
] as const;

function runGenerator(args: readonly string[]) {
  const result = spawnSync(
    'pnpm',
    ['exec', 'tsx', 'scripts/generate-profiler-trace.ts', ...args],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  return { status: result.status, stderr: result.stderr };
}

function runGeneratorDetailed(args: readonly string[]) {
  const result = spawnSync(
    'pnpm',
    ['exec', 'tsx', 'scripts/generate-profiler-trace.ts', ...args],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

function withMutatedSchema(
  mutate: (schema: Record<string, unknown>) => void,
  assertion: () => void,
): void {
  const original = readFileSync(schemaPath, 'utf8');
  try {
    const schema = JSON.parse(original) as Record<string, unknown>;
    mutate(schema);
    writeFileSync(schemaPath, `${JSON.stringify(schema, null, 2)}\n`, 'utf8');
    assertion();
  } finally {
    writeFileSync(schemaPath, original, 'utf8');
  }
}

function withDeletedOutputs(assertion: () => void): void {
  const originals = generatedPaths.map((path) => ({
    path,
    contents: readFileSync(path),
  }));
  try {
    for (const { path } of originals) unlinkSync(path);
    assertion();
  } finally {
    for (const { path, contents } of originals) writeFileSync(path, contents);
  }
}

function expectSchemaFailure(
  mutate: (schema: Record<string, unknown>) => void,
  expectedError: string,
): void {
  withMutatedSchema(mutate, () => {
    const result = runGeneratorDetailed(['--check']);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(expectedError);
  });
}

describe('profiler trace v2 schema', () => {
  it('keeps generated outputs current and decodes the complete fixture', () => {
    expect(runGenerator(['--check'])).toEqual({ status: 0, stderr: '' });

    expect(decodeTraceFixture(TRACE_V2_ROUND_TRIP_FIXTURE)).toEqual(
      TRACE_V2_ROUND_TRIP_EXPECTED,
    );
  });

  it('reports every stale artifact without writing either one', () => {
    const originals = generatedPaths.map((path) => ({
      path,
      contents: readFileSync(path),
    }));
    try {
      for (const { path, contents } of originals) {
        writeFileSync(path, Buffer.concat([contents, Buffer.from('\n// stale\n')]));
      }
      const beforeCheck = generatedPaths.map((path) => ({
        contents: readFileSync(path),
        mtimeMs: statSync(path).mtimeMs,
      }));

      const result = runGeneratorDetailed(['--check']);

      expect(result).toEqual({
        status: 1,
        stderr: '',
        stdout: generatedPaths
          .map((path) => `stale ${relative(repoRoot, path)}\n`)
          .join(''),
      });
      expect(
        generatedPaths.map((path) => ({
          contents: readFileSync(path),
          mtimeMs: statSync(path).mtimeMs,
        })),
      ).toEqual(beforeCheck);
    } finally {
      for (const { path, contents } of originals) writeFileSync(path, contents);
    }
  });

  it('rejects duplicate IDs', () => {
    expectSchemaFailure((schema) => {
      const producerIds = schema.producerIds as Record<string, number>;
      producerIds['native-render'] = producerIds.ts!;
    }, 'is duplicated');
  });

  it('rejects renumbered durable IDs even if generated outputs are absent', () => {
    withMutatedSchema((schema) => {
      (schema.producerIds as Record<string, number>).ts = 99;
    }, () => {
      withDeletedOutputs(() => {
        const result = runGeneratorDetailed(['--write']);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('durable compatibility');
      });
    });
  });

  it('rejects removed durable IDs even if generated outputs are absent', () => {
    withMutatedSchema((schema) => {
      schema.producers = (schema.producers as string[]).filter(
        (producer) => producer !== 'ts',
      );
      delete (schema.producerIds as Record<string, number>).ts;
    }, () => {
      withDeletedOutputs(() => {
        const result = runGeneratorDetailed(['--write']);
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('durable compatibility');
      });
    });
  });

  it.each([
    ['POSIX traversal', '../secret.ts'],
    ['Windows backslash traversal', '..\\secret.ts'],
    ['Windows drive-absolute path', 'C:\\Users\\me\\file.ts'],
    ['Windows drive-relative path', 'C:relative.ts'],
    ['Windows UNC path', '\\\\server\\share\\file.ts'],
  ])('rejects %s source-site paths', (_label, path) => {
    expectSchemaFailure((schema) => {
      ((schema.sites as Array<Record<string, unknown>>)[0]!).path = path;
    }, 'repository-relative');
  });

  it('rejects blank source-site symbols', () => {
    expectSchemaFailure((schema) => {
      ((schema.sites as Array<Record<string, unknown>>)[0]!).symbol = '   ';
    }, 'missing a symbol');
  });
});
