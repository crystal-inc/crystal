import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  decodeCompactFrameContextV2,
  decodeTraceFixture,
  encodeCompactFrameContextV2,
  TRACE_CLOCKS,
  TRACE_LOSS_SOURCES,
  TRACE_PROBES,
  TRACE_PRODUCERS,
  TRACE_SITE_CATALOG,
  TRACE_V2_ROUND_TRIP_EXPECTED,
  TRACE_V2_ROUND_TRIP_FIXTURE,
} from '../../../src/render-core/trace/generated/profilerTraceV2';
import {
  decodeTraceProducerId,
  decodeTraceProducerSeq,
  type TraceCapabilitiesV2,
  type TraceLossSource,
} from '../../../src/render-core/trace/traceTypes';

const repoRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../..',
);
const schemaPath = join(
  repoRoot,
  'packages/render-core/schema/profiler-trace-v2.json',
);
const generatedPaths = [
  join(
    repoRoot,
    'packages/renderer/src/render-core/trace/generated/profilerTraceV2.ts',
  ),
  join(repoRoot, 'packages/render-core/src/trace/generated_schema_v2.rs'),
] as const;

interface GeneratorFixture {
  readonly root: string;
  readonly schemaPath: string;
  readonly generatedPaths: readonly [string, string];
}

const tsxLoader = process.allowedNodeEnvironmentFlags.has('--import')
  ? pathToFileURL(createRequire(join(repoRoot, 'package.json')).resolve('tsx'))
      .href
  : null;

function runGenerator(args: readonly string[], root = repoRoot) {
  const script = join(root, 'scripts/generate-profiler-trace.ts');
  // Exercise the shipped package command once. Fixture cases run the same
  // entry in a clean Node process without pnpm and the tsx launcher.
  const result =
    root === repoRoot || tsxLoader === null
      ? spawnSync('pnpm', ['exec', 'tsx', script, ...args], {
          cwd: repoRoot,
          encoding: 'utf8',
        })
      : spawnSync(process.execPath, ['--import', tsxLoader, script, ...args], {
          cwd: repoRoot,
          encoding: 'utf8',
        });
  return {
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout,
  };
}

function withGeneratorFixture(
  assertion: (fixture: GeneratorFixture) => void,
): void {
  const root = mkdtempSync(join(tmpdir(), 'profiler-trace-generator-'));
  const fixture: GeneratorFixture = {
    root,
    schemaPath: join(
      root,
      'packages/render-core/schema/profiler-trace-v2.json',
    ),
    generatedPaths: [
      join(
        root,
        'packages/renderer/src/render-core/trace/generated/profilerTraceV2.ts',
      ),
      join(root, 'packages/render-core/src/trace/generated_schema_v2.rs'),
    ],
  };
  const files = [
    [
      join(repoRoot, 'scripts/generate-profiler-trace.ts'),
      join(root, 'scripts/generate-profiler-trace.ts'),
    ],
    [schemaPath, fixture.schemaPath],
    ...generatedPaths.map((path, index) => [
      path,
      fixture.generatedPaths[index]!,
    ]),
  ] as const;

  try {
    for (const [source, target] of files) {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(source, target);
    }
    assertion(fixture);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function withMutatedSchema(
  fixture: GeneratorFixture,
  mutate: (schema: Record<string, unknown>) => void,
  assertion: () => void,
): void {
  const original = readFileSync(fixture.schemaPath, 'utf8');
  try {
    const schema = JSON.parse(original) as Record<string, unknown>;
    mutate(schema);
    writeFileSync(
      fixture.schemaPath,
      `${JSON.stringify(schema, null, 2)}\n`,
      'utf8',
    );
    assertion();
  } finally {
    writeFileSync(fixture.schemaPath, original, 'utf8');
  }
}

function withDeletedOutputs(
  fixture: GeneratorFixture,
  assertion: () => void,
): void {
  const originals = fixture.generatedPaths.map((path) => ({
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
  fixture: GeneratorFixture,
  mutate: (schema: Record<string, unknown>) => void,
  expectedError: string,
  flag: '--check' | '--write' = '--check',
): void {
  withMutatedSchema(fixture, mutate, () => {
    const result = runGenerator([flag], fixture.root);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(expectedError);
  });
}

describe('profiler trace v2 schema', () => {
  it('preserves existing IDs and exposes sequence and qualification evidence', () => {
    const capabilities: TraceCapabilitiesV2 = {
      v: 2,
      producerId: decodeTraceProducerId(1),
      sequenceBase: decodeTraceProducerSeq(41),
      recordKinds: ['trace-capabilities'],
      actions: ['signal'],
      subjects: ['session'],
      reasons: ['manual'],
    };
    const lossSources: readonly TraceLossSource[] = [
      'ts-pending-queue',
      'native-recorder',
      'native-runtime',
      'causal-overflow',
      'session-writer',
    ];

    expect(capabilities).toEqual({
      v: 2,
      producerId: 1,
      sequenceBase: 41,
      recordKinds: ['trace-capabilities'],
      actions: ['signal'],
      subjects: ['session'],
      reasons: ['manual'],
    });
    expect(TRACE_PRODUCERS).toEqual({
      ts: 1,
      'native-render': 2,
      'native-watchdog': 3,
      'session-writer': 4,
      'wasm-render': 5,
    });
    expect(TRACE_PROBES).toEqual({
      'ts-routing': 1,
      'native-cpu': 2,
      'gpu-timestamps': 3,
      queue: 4,
      present: 5,
      'pixel-verification': 6,
      'input-to-present': 7,
    });
    expect(TRACE_CLOCKS).toEqual({
      'performance-now': 1,
      'rust-instant': 2,
      'metal-gpu': 3,
      'display-present': 4,
    });
    expect(TRACE_LOSS_SOURCES).toEqual({
      'ts-pending-queue': 1,
      'native-recorder': 2,
      'native-runtime': 3,
      'causal-overflow': 4,
      'session-writer': 5,
    });
    expect(lossSources).toEqual(Object.keys(TRACE_LOSS_SOURCES));
  });

  it('matches the fixed all-fields compact-context golden', () => {
    const golden = Uint8Array.from([
      0x3f, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 5, 0, 2, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0,
      0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 6, 0, 0, 0,
      0, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const context = {
      commitRef: { producerId: 1 as const, producerSeq: 1 },
      causeRef: { producerId: 5 as const, producerSeq: 2 },
      sceneRevision: 3,
      viewportRevision: 4,
      inputSeq: 5,
      gestureSeq: 6,
      scenarioStepSeq: 7,
    };

    expect(encodeCompactFrameContextV2(context)).toEqual(golden);
    expect(decodeCompactFrameContextV2(golden)).toEqual(context);
  });

  it('round-trips the compact frame context without trailing data', () => {
    const context = {
      commitRef: { producerId: 1 as const, producerSeq: 41 },
      causeRef: { producerId: 5 as const, producerSeq: 17 },
      sceneRevision: 101,
      viewportRevision: 202,
      inputSeq: 303,
      gestureSeq: 404,
      scenarioStepSeq: 505,
    };

    const encoded = encodeCompactFrameContextV2(context);

    expect(encoded.byteLength).toBe(61);
    expect(decodeCompactFrameContextV2(encoded)).toEqual(context);
    expect(() =>
      decodeCompactFrameContextV2(Uint8Array.from([...encoded, 0])),
    ).toThrow('trailing compact frame context bytes');
  });

  it('rejects non-canonical compact context identities and framing', () => {
    const encoded = encodeCompactFrameContextV2({
      commitRef: { producerId: 1, producerSeq: 1 },
    });
    const unknownFlags = encoded.slice();
    unknownFlags[0] = 0x80;
    const unknownProducer = encoded.slice();
    unknownProducer[1] = 6;
    unknownProducer[2] = 0;
    const unsafeSequence = encoded.slice();
    new DataView(
      unsafeSequence.buffer,
      unsafeSequence.byteOffset,
      unsafeSequence.byteLength,
    ).setBigUint64(3, BigInt(Number.MAX_SAFE_INTEGER) + 1n, true);

    expect(() => decodeCompactFrameContextV2(unknownFlags)).toThrow(
      'unknown compact frame context flags',
    );
    expect(() => decodeCompactFrameContextV2(unknownProducer)).toThrow(
      'known producer ID',
    );
    expect(() => decodeCompactFrameContextV2(unsafeSequence)).toThrow(
      'Number.MAX_SAFE_INTEGER',
    );
    expect(() => decodeCompactFrameContextV2(encoded.subarray(0, 10))).toThrow(
      'truncated compact frame context',
    );
    expect(() =>
      encodeCompactFrameContextV2({
        commitRef: { producerId: 1, producerSeq: 0 },
      }),
    ).toThrow('commitRef.producerSeq');
  });

  it('keeps both generated languages current with the exact fixture and producer membership', () => {
    expect(runGenerator(['--check'])).toEqual({
      status: 0,
      stderr: '',
      stdout: '',
    });
    expect(decodeTraceFixture(TRACE_V2_ROUND_TRIP_FIXTURE)).toEqual(
      TRACE_V2_ROUND_TRIP_EXPECTED,
    );

    const rust = readFileSync(generatedPaths[1], 'utf8');

    expect(rust).toContain('matches!(id, TRACE_PRODUCER_TS');
    expect(rust).not.toMatch(/TRACE_PRODUCER_TS\.\.=TRACE_PRODUCER_/);
  });

  it('pins exact lineage attribution and additive loss sites in the catalog', () => {
    const nativeCommit = TRACE_SITE_CATALOG.get(5)!;
    const renderFrame = TRACE_SITE_CATALOG.get(6)!;
    const renderPresent = TRACE_SITE_CATALOG.get(7)!;
    const causalOverflow = TRACE_SITE_CATALOG.get(12)!;

    expect(nativeCommit.semanticDescription).toContain(
      'samples[0].score is the exact unknown-contributor count',
    );
    expect(causalOverflow.semanticDescription).toContain(
      'samples[0].score is the exact omitted-contributor count',
    );
    expect(renderFrame.allowedReasons).toContain('broken-causal-lineage');
    expect(renderPresent.allowedReasons).toContain('broken-causal-lineage');

    expect(
      [14, 15, 16, 17].map((siteId) => TRACE_SITE_CATALOG.get(siteId)),
    ).toEqual([
      expect.objectContaining({
        key: 'rust.profile.recorder-drop',
        path: 'packages/render-core/src/trace/recorder.rs',
        allowedReasons: ['records-dropped'],
        allowedSubjects: ['profiler'],
      }),
      expect.objectContaining({
        key: 'rust.profile.runtime-encode',
        path: 'packages/render-core/src/trace/sink.rs',
        allowedReasons: ['sink-degraded'],
        allowedSubjects: ['transport'],
      }),
      expect.objectContaining({
        key: 'rust.profile.runtime-full',
        path: 'packages/render-core/src/trace/sink.rs',
        allowedReasons: ['sink-degraded'],
        allowedSubjects: ['transport'],
      }),
      expect.objectContaining({
        key: 'rust.profile.runtime-closed',
        path: 'packages/render-core/src/trace/sink.rs',
        allowedReasons: ['sink-degraded'],
        allowedSubjects: ['transport'],
      }),
    ]);
    for (const siteId of [14, 15, 16, 17]) {
      expect(TRACE_SITE_CATALOG.get(siteId)?.semanticDescription).toContain(
        'samples[0].score is the affected priority ID',
      );
    }
  });

  it('reports every stale artifact without writing either one', () => {
    withGeneratorFixture((fixture) => {
      for (const path of fixture.generatedPaths) {
        const contents = readFileSync(path);
        writeFileSync(
          path,
          Buffer.concat([contents, Buffer.from('\n// stale\n')]),
        );
      }
      const beforeCheck = fixture.generatedPaths.map((path) => ({
        contents: readFileSync(path),
        mtimeMs: statSync(path).mtimeMs,
      }));

      const result = runGenerator(['--check'], fixture.root);

      expect(result).toEqual({
        status: 1,
        stderr: '',
        stdout: fixture.generatedPaths
          .map((path) => `stale ${relative(fixture.root, path)}\n`)
          .join(''),
      });
      expect(
        fixture.generatedPaths.map((path) => ({
          contents: readFileSync(path),
          mtimeMs: statSync(path).mtimeMs,
        })),
      ).toEqual(beforeCheck);
    });
  });

  it('rejects duplicate IDs and blank source symbols', () => {
    withGeneratorFixture((fixture) => {
      expectSchemaFailure(
        fixture,
        (schema) => {
          const producerIds = schema.producerIds as Record<string, number>;
          producerIds['native-render'] = producerIds.ts!;
        },
        'is duplicated',
      );
      expectSchemaFailure(
        fixture,
        (schema) => {
          (schema.sites as Array<Record<string, unknown>>)[0]!.symbol = '   ';
        },
        'missing a symbol',
      );
    });
  });

  it('rejects renumbered and removed producer IDs with both outputs absent', () => {
    withGeneratorFixture((fixture) => {
      withDeletedOutputs(fixture, () => {
        expectSchemaFailure(
          fixture,
          (schema) => {
            (schema.producerIds as Record<string, number>).ts = 99;
          },
          'durable compatibility entry producers.ts was removed or renumbered',
          '--write',
        );
        expect(fixture.generatedPaths.some(existsSync)).toBe(false);

        expectSchemaFailure(
          fixture,
          (schema) => {
            schema.producers = (schema.producers as string[]).filter(
              (producer) => producer !== 'ts',
            );
            delete (schema.producerIds as Record<string, number>).ts;
          },
          'durable compatibility entries for producers were removed or added',
          '--write',
        );
        expect(fixture.generatedPaths.some(existsSync)).toBe(false);
      });
    });
  });

  it('rejects independent renumbering of probes, clocks, and loss sources', () => {
    withGeneratorFixture((fixture) => {
      for (const [idMapName, vocabularyName, key] of [
        ['probeIds', 'probes', 'ts-routing'],
        ['clockIds', 'clocks', 'performance-now'],
        ['lossSourceIds', 'lossSources', 'native-runtime'],
      ] as const) {
        expectSchemaFailure(
          fixture,
          (schema) => {
            (schema[idMapName] as Record<string, number>)[key] = 99;
          },
          `durable compatibility entry ${vocabularyName}.${key} was removed or renumbered`,
        );
      }
    });
  });

  it('rejects independent non-repository source-site paths', () => {
    withGeneratorFixture((fixture) => {
      for (const [path, reason] of [
        ['../secret.ts', 'without traversal'],
        ['..\\secret.ts', 'use forward slashes'],
        ['C:\\Users\\me\\file.ts', 'not drive-prefixed'],
        ['C:relative.ts', 'not drive-prefixed'],
        ['\\\\server\\share\\file.ts', 'not UNC'],
      ] as const) {
        expectSchemaFailure(
          fixture,
          (schema) => {
            (schema.sites as Array<Record<string, unknown>>)[0]!.path = path;
          },
          reason,
        );
      }
    });
  });
});
