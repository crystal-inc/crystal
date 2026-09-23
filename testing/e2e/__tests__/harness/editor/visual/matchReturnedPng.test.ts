import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { encode } from 'fast-png';

import { testExecution } from '../../../support/executionTestUtils.ts';
import {
  MACOS_TARGET,
  WEB_TARGET,
} from '../../../../harness/core/runtime/target.ts';
import {
  createReturnedPngMatcher,
  rendererBaselineKey,
  returnedPngBaselinePaths,
  type ReturnedPngFileSystem,
} from '../../../../harness/editor/visual/matchReturnedPng.ts';
import {
  RETURNED_RENDER_PNG_LIMITS,
  validateSupportedPng,
} from '../../../../harness/editor/visual/pngComparison.ts';
import type { CandidateRenderPngResult } from '../../../../harness/candidate-render/candidateRender.ts';

function hash(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function rgbaPng(
  width: number,
  pixel: (index: number) => readonly [number, number, number, number],
): Buffer {
  const data = new Uint8Array(width * 4);
  for (let index = 0; index < width; index += 1) {
    data.set(pixel(index), index * 4);
  }
  return Buffer.from(encode({ width, height: 1, channels: 4, depth: 8, data }));
}

const RED_200 = rgbaPng(200, () => [255, 0, 0, 255]);

function hostilePngHeader(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes;
}

function result(
  pngBytes: Buffer = RED_200,
  overrides: Record<string, unknown> = {},
): CandidateRenderPngResult {
  const artifact = {
    artifactKind: 'root' as const,
    artifactId: 'canonical-root:0000',
    rootId: 'frontier-render-capability-root',
    sourceSnapshotHash: `sha256:${'a'.repeat(64)}`,
    rootIds: ['frontier-render-capability-root'],
    sha256: hash(pngBytes),
    width: 200,
    height: 1,
    renderer: {
      rendererId: 'render-core',
      buildId: `sha256:${'b'.repeat(64)}`,
      backend: 'wasm-skia',
      colorProfile: 'srgb',
    },
    byteLength: pngBytes.length,
    chunkCount: 1,
    ...overrides,
  };
  return {
    status: {
      schemaVersion: 1,
      state: 'succeeded',
      runId: 1,
      scenario: 'capability-corpus',
      artifact,
    },
    pngBytes: Buffer.from(pngBytes),
  } as CandidateRenderPngResult;
}

interface TempMatcher {
  readonly e2eRoot: string;
  readonly specFile: string;
  readonly matcher: ReturnType<typeof createReturnedPngMatcher>;
  readonly updateMatcher: ReturnType<typeof createReturnedPngMatcher>;
}

const tempRoots = new Set<string>();

async function tempMatcher(
  fileSystem?: ReturnedPngFileSystem,
): Promise<TempMatcher> {
  const e2eRoot = await mkdtemp(join(tmpdir(), 'frontier-returned-png-'));
  tempRoots.add(e2eRoot);
  const specFile = join(
    e2eRoot,
    'specs',
    'renderer',
    'candidate-render.exact-png.e2e.ts',
  );
  await mkdir(dirname(specFile), { recursive: true });
  await writeFile(specFile, '// unit owner\n');
  return {
    e2eRoot,
    specFile,
    matcher: createReturnedPngMatcher({
      e2eRoot,
      fileSystem,
      isUpdate: () => false,
    }),
    updateMatcher: createReturnedPngMatcher({
      e2eRoot,
      fileSystem,
      isUpdate: () => true,
    }),
  };
}

afterEach(async () => {
  await Promise.all(
    [...tempRoots].map(async (root) => {
      tempRoots.delete(root);
      await rm(root, { recursive: true, force: true });
    }),
  );
});

describe('returned PNG identity and path trust', () => {
  it('derives the renderer directory from every length-delimited identity field', () => {
    const base = {
      rendererId: 'ab',
      buildId: `sha256:${'b'.repeat(64)}`,
      backend: 'c',
      colorProfile: 'srgb',
    };
    const keys = new Set([
      rendererBaselineKey(base),
      rendererBaselineKey({ ...base, rendererId: 'a', backend: 'bc' }),
      rendererBaselineKey({ ...base, buildId: `sha256:${'c'.repeat(64)}` }),
      rendererBaselineKey({ ...base, backend: 'metal' }),
      rendererBaselineKey({ ...base, colorProfile: 'display-p3' }),
    ]);
    assert.equal(keys.size, 5);
    for (const key of keys) assert.match(key, /^renderer-[a-f0-9]{64}$/);
  });

  it('rejects unsafe tags, specs outside renderer, non-files, and symlinked owners', async () => {
    const setup = await tempMatcher();
    await assert.rejects(
      setup.matcher(
        result(),
        WEB_TARGET,
        testExecution(WEB_TARGET),
        '../escape',
        setup.specFile,
      ),
      /safe lowercase kebab-case/,
    );

    const outside = join(setup.e2eRoot, 'specs', 'author', 'owner.e2e.ts');
    await mkdir(dirname(outside), { recursive: true });
    await writeFile(outside, '// outside\n');
    await assert.rejects(
      setup.matcher(
        result(),
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        outside,
      ),
      /must be beneath.*specs.*renderer/i,
    );

    const symlink = join(dirname(setup.specFile), 'symlink-owner.e2e.ts');
    await (await import('node:fs/promises')).symlink(setup.specFile, symlink);
    await assert.rejects(
      setup.matcher(
        result(),
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        symlink,
      ),
      /symbolic link/,
    );
  });
});

describe('returned PNG live evidence validation', () => {
  it('rejects invalid/unsupported PNG, dimension, digest, profile, roots, and renderer identity before update', async () => {
    const setup = await tempMatcher();
    const cases: readonly [CandidateRenderPngResult, RegExp][] = [
      [result(Buffer.from('not png')), /not a valid PNG/],
      [result(RED_200, { width: 201 }), /dimensions.*200x1.*201x1/i],
      [result(RED_200, { sha256: `sha256:${'0'.repeat(64)}` }), /digest/i],
      [result(RED_200, { rootIds: [] }), /rootIds/],
      [result(RED_200, { rootIds: ['same', 'same'] }), /unique/],
      [result(RED_200, { sourceSnapshotHash: 'unsafe' }), /sourceSnapshotHash/],
      [
        result(RED_200, {
          renderer: {
            rendererId: '',
            buildId: `sha256:${'b'.repeat(64)}`,
            backend: 'wasm-skia',
            colorProfile: 'srgb',
          },
        }),
        /rendererId/,
      ],
    ];
    for (const [candidate, expected] of cases) {
      await assert.rejects(
        setup.updateMatcher(
          candidate,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        expected,
      );
    }
    await assert.rejects(
      setup.updateMatcher(
        result(),
        WEB_TARGET,
        testExecution(MACOS_TARGET),
        'capability-corpus',
        setup.specFile,
      ),
      /execution profile does not belong to its target/i,
    );
  });

  it('rejects encoded-size and IHDR allocation bombs before PNG decode', async () => {
    const setup = await tempMatcher();
    const oversized = Buffer.alloc(4 * 1024 * 1024 + 1);
    await assert.rejects(
      setup.updateMatcher(
        result(oversized),
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      ),
      /Returned PNG exceeds 4194304 encoded bytes/,
    );
    assert.throws(
      () =>
        validateSupportedPng(
          hostilePngHeader(4097, 1),
          'Hostile PNG',
          RETURNED_RENDER_PNG_LIMITS,
        ),
      /Hostile PNG dimensions 4097x1 exceed the supported limit/,
    );
  });

  it('copies caller-owned bytes and metadata before the first await', async () => {
    const setup = await tempMatcher();
    const live = result();
    const promise = setup.updateMatcher(
      live,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    live.pngBytes.fill(0);
    (live.status.artifact.rootIds as string[])[0] = 'mutated';
    await promise;

    const paths = returnedPngBaselinePaths(
      live.status.artifact.renderer,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    assert.deepEqual(await readFile(paths.png), RED_200);
    const metadata = JSON.parse(await readFile(paths.metadata, 'utf8')) as {
      artifact: { rootIds: string[] };
    };
    assert.deepEqual(metadata.artifact.rootIds, [
      'frontier-render-capability-root',
    ]);
  });
});

describe('returned PNG baseline pair', () => {
  it('writes canonical metadata only in update mode and clean mode is read-only', async () => {
    const setup = await tempMatcher();
    const live = result();
    const paths = returnedPngBaselinePaths(
      live.status.artifact.renderer,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    await assert.rejects(
      setup.matcher(
        live,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      ),
      /Missing .*returned-PNG baseline.*capability-corpus\.png/i,
    );
    await setup.updateMatcher(
      live,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const beforePng = await readFile(paths.png);
    const beforeMetadata = await readFile(paths.metadata, 'utf8');
    assert.equal(beforeMetadata.endsWith('\n'), true);
    assert.deepEqual(JSON.parse(beforeMetadata), {
      schemaVersion: 1,
      targetId: WEB_TARGET.id,
      executionProfileKey: testExecution(WEB_TARGET).profile.key,
      visualBaselineKey: testExecution(WEB_TARGET).profile.visualBaselineKey,
      renderer: live.status.artifact.renderer,
      artifact: {
        sourceSnapshotHash: live.status.artifact.sourceSnapshotHash,
        rootIds: ['frontier-render-capability-root'],
        width: 200,
        height: 1,
        sha256: hash(RED_200),
      },
    });
    await setup.matcher(
      live,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    assert.deepEqual(await readFile(paths.png), beforePng);
    assert.equal(await readFile(paths.metadata, 'utf8'), beforeMetadata);
  });

  it('rejects oversized baseline files from stat without reading them', async () => {
    const setup = await tempMatcher();
    const live = result();
    await setup.updateMatcher(
      live,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const paths = returnedPngBaselinePaths(
      live.status.artifact.renderer,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const nodeFs = (
      await import('../../../../harness/editor/visual/matchReturnedPng.ts')
    ).nodeReturnedPngFileSystem;

    for (const [oversizedPath, size, expected] of [
      [paths.png, 4 * 1024 * 1024 + 1, /baseline PNG exceeds 4194304 bytes/i],
      [paths.metadata, 32 * 1024 + 1, /metadata exceeds 32768 bytes/i],
    ] as const) {
      let oversizedRead = false;
      const boundedFs: ReturnedPngFileSystem = {
        ...nodeFs,
        async lstat(path) {
          const stat = await nodeFs.lstat(path);
          if (basename(path) !== basename(oversizedPath)) return stat;
          return {
            size,
            isFile: () => true,
            isDirectory: () => false,
            isSymbolicLink: () => false,
          };
        },
        async readFile(path) {
          if (basename(path) === basename(oversizedPath)) {
            oversizedRead = true;
            throw new Error('oversized baseline file must not be read');
          }
          return nodeFs.readFile(path);
        },
      };
      const boundedMatcher = createReturnedPngMatcher({
        e2eRoot: setup.e2eRoot,
        fileSystem: boundedFs,
        isUpdate: () => false,
      });
      await assert.rejects(
        boundedMatcher(
          live,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        expected,
      );
      assert.equal(oversizedRead, false);
    }
  });

  it('fails closed when any transaction residue is present', async () => {
    const setup = await tempMatcher();
    const live = result();
    await setup.updateMatcher(
      live,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const paths = returnedPngBaselinePaths(
      live.status.artifact.renderer,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    await writeFile(
      join(dirname(paths.png), '.returned-png-stale-png.stage'),
      '',
    );

    for (const matcher of [setup.matcher, setup.updateMatcher]) {
      await assert.rejects(
        matcher(
          live,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        /transaction residue/i,
      );
    }
  });

  it('rejects partial, extra-key, identity-drift, and digest-drift pairs in both modes', async () => {
    const setup = await tempMatcher();
    const live = result();
    const paths = returnedPngBaselinePaths(
      live.status.artifact.renderer,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    await mkdir(dirname(paths.png), { recursive: true });
    await writeFile(paths.png, RED_200);
    for (const matcher of [setup.matcher, setup.updateMatcher]) {
      await assert.rejects(
        matcher(
          live,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        /partial.*baseline pair/i,
      );
    }

    await rm(paths.png);
    await setup.updateMatcher(
      live,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const metadata = JSON.parse(
      await readFile(paths.metadata, 'utf8'),
    ) as Record<string, unknown>;
    metadata.hostile = true;
    await writeFile(paths.metadata, `${JSON.stringify(metadata)}\n`);
    await assert.rejects(
      setup.matcher(
        live,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      ),
      /unknown field.*hostile/,
    );
  });

  it('caps metadata before parsing and lets explicit update rebind a valid old pair', async () => {
    const setup = await tempMatcher();
    const original = result();
    await setup.updateMatcher(
      original,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const paths = returnedPngBaselinePaths(
      original.status.artifact.renderer,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const originalMetadata = await readFile(paths.metadata);
    await writeFile(paths.metadata, Buffer.alloc(32 * 1024 + 1, 0x20));
    for (const matcher of [setup.matcher, setup.updateMatcher]) {
      await assert.rejects(
        matcher(
          original,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        /metadata exceeds 32768 bytes/,
      );
    }

    await writeFile(paths.metadata, originalMetadata);
    const reboundBytes = rgbaPng(100, () => [0, 255, 0, 255]);
    const rebound = result(reboundBytes, {
      rootId: 'frontier-render-rebound-root',
      rootIds: ['frontier-render-rebound-root'],
      sourceSnapshotHash: `sha256:${'d'.repeat(64)}`,
      width: 100,
    });
    await assert.rejects(
      setup.matcher(
        rebound,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      ),
      /artifact identity.*does not match/i,
    );
    await setup.updateMatcher(
      rebound,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    await setup.matcher(
      rebound,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
  });

  it('accepts exactly 0.5% mismatch and rejects 1% with diagnostics', async () => {
    const setup = await tempMatcher();
    const baseline = result(RED_200);
    await setup.updateMatcher(
      baseline,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const halfPercent = rgbaPng(200, (index) =>
      index === 0 ? [0, 0, 255, 255] : [255, 0, 0, 255],
    );
    await setup.matcher(
      result(halfPercent),
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );

    const onePercent = rgbaPng(200, (index) =>
      index < 2 ? [0, 0, 255, 255] : [255, 0, 0, 255],
    );
    await assert.rejects(
      setup.matcher(
        result(onePercent),
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      ),
      /differs by 1%.*maximum is 0\.5%/,
    );
  });

  it('rolls an existing valid pair back byte-for-byte on every recoverable rename failure', async () => {
    const setup = await tempMatcher();
    const original = result(RED_200);
    await setup.updateMatcher(
      original,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const paths = returnedPngBaselinePaths(
      original.status.artifact.renderer,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const before = [await readFile(paths.png), await readFile(paths.metadata)];

    for (const failAt of [1, 2, 3, 4]) {
      let calls = 0;
      const failingFs: ReturnedPngFileSystem = {
        ...(
          await import('../../../../harness/editor/visual/matchReturnedPng.ts')
        ).nodeReturnedPngFileSystem,
        async rename(from, to) {
          calls += 1;
          if (calls === failAt) throw new Error(`injected rename ${failAt}`);
          await rename(from, to);
        },
      };
      const failing = createReturnedPngMatcher({
        e2eRoot: setup.e2eRoot,
        fileSystem: failingFs,
        isUpdate: () => true,
      });
      const next = rgbaPng(200, () => [0, 255, 0, 255]);
      await assert.rejects(
        failing(
          result(next),
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        new RegExp(`injected rename ${failAt}`),
      );
      assert.deepEqual(await readFile(paths.png), before[0]);
      assert.deepEqual(await readFile(paths.metadata), before[1]);
    }
  });

  it('never leaves a partial pair when either final rename fails for a missing baseline', async () => {
    for (const failAt of [1, 2]) {
      const setup = await tempMatcher();
      const live = result();
      const paths = returnedPngBaselinePaths(
        live.status.artifact.renderer,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      );
      const nodeFs = (
        await import('../../../../harness/editor/visual/matchReturnedPng.ts')
      ).nodeReturnedPngFileSystem;
      let calls = 0;
      const failingFs: ReturnedPngFileSystem = {
        ...nodeFs,
        async rename(from, to) {
          calls += 1;
          if (calls === failAt)
            throw new Error(`injected final rename ${failAt}`);
          await nodeFs.rename(from, to);
        },
      };
      const failing = createReturnedPngMatcher({
        e2eRoot: setup.e2eRoot,
        fileSystem: failingFs,
        isUpdate: () => true,
      });
      await assert.rejects(
        failing(
          live,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        new RegExp(`injected final rename ${failAt}`),
      );
      await assert.rejects(readFile(paths.png), { code: 'ENOENT' });
      await assert.rejects(readFile(paths.metadata), { code: 'ENOENT' });
      assert.deepEqual(
        (await readdir(dirname(paths.png))).filter((entry) =>
          entry.startsWith('.returned-png-'),
        ),
        [],
      );
    }
  });

  it('reports rollback rename failures with the primary error and preserves recovery backups', async () => {
    for (const rollbackFailAt of [5, 6]) {
      const setup = await tempMatcher();
      const original = result();
      await setup.updateMatcher(
        original,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      );
      const paths = returnedPngBaselinePaths(
        original.status.artifact.renderer,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      );
      const nodeFs = (
        await import('../../../../harness/editor/visual/matchReturnedPng.ts')
      ).nodeReturnedPngFileSystem;
      let calls = 0;
      const failingFs: ReturnedPngFileSystem = {
        ...nodeFs,
        async rename(from, to) {
          calls += 1;
          if (calls === 4) throw new Error('injected primary final rename');
          if (calls === rollbackFailAt) {
            throw new Error(`injected rollback rename ${rollbackFailAt}`);
          }
          await nodeFs.rename(from, to);
        },
      };
      const failing = createReturnedPngMatcher({
        e2eRoot: setup.e2eRoot,
        fileSystem: failingFs,
        isUpdate: () => true,
      });
      await assert.rejects(
        failing(
          result(rgbaPng(200, () => [0, 255, 0, 255])),
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        (error: unknown) => {
          assert.ok(error instanceof AggregateError);
          assert.match(error.message, /rollback was incomplete/i);
          assert.match(String(error.errors[0]), /primary final rename/);
          assert.match(
            String(error.errors[1]),
            new RegExp(`rollback rename ${rollbackFailAt}`),
          );
          return true;
        },
      );
      const residue = (await readdir(dirname(paths.png))).filter((entry) =>
        entry.startsWith('.returned-png-'),
      );
      assert.ok(residue.some((entry) => entry.endsWith('.backup')));
      await assert.rejects(
        setup.matcher(
          original,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        /transaction residue/i,
      );
    }
  });

  it('rolls back every exclusive open/write/fsync/close stage without residue', async () => {
    const setup = await tempMatcher();
    const original = result();
    await setup.updateMatcher(
      original,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const paths = returnedPngBaselinePaths(
      original.status.artifact.renderer,
      WEB_TARGET,
      testExecution(WEB_TARGET),
      'capability-corpus',
      setup.specFile,
    );
    const nodeFs = (
      await import('../../../../harness/editor/visual/matchReturnedPng.ts')
    ).nodeReturnedPngFileSystem;
    const before = [await readFile(paths.png), await readFile(paths.metadata)];

    for (const operation of ['open', 'writeFile', 'sync', 'close'] as const) {
      for (const suffix of [
        'png.stage',
        'metadata.stage',
        'png.backup',
        'metadata.backup',
      ]) {
        const stageFailingFs: ReturnedPngFileSystem = {
          ...nodeFs,
          async open(path, flags, mode) {
            if (operation === 'open' && path.endsWith(suffix)) {
              throw new Error(`injected ${operation} ${suffix}`);
            }
            const handle = await nodeFs.open(path, flags, mode);
            return {
              async writeFile(data) {
                if (operation === 'writeFile' && path.endsWith(suffix)) {
                  throw new Error(`injected ${operation} ${suffix}`);
                }
                await handle.writeFile(data);
              },
              async sync() {
                if (operation === 'sync' && path.endsWith(suffix)) {
                  throw new Error(`injected ${operation} ${suffix}`);
                }
                await handle.sync();
              },
              async close() {
                await handle.close();
                if (operation === 'close' && path.endsWith(suffix)) {
                  throw new Error(`injected ${operation} ${suffix}`);
                }
              },
            };
          },
        };
        const failing = createReturnedPngMatcher({
          e2eRoot: setup.e2eRoot,
          fileSystem: stageFailingFs,
          isUpdate: () => true,
        });
        await assert.rejects(
          failing(
            result(rgbaPng(200, () => [0, 255, 0, 255])),
            WEB_TARGET,
            testExecution(WEB_TARGET),
            'capability-corpus',
            setup.specFile,
          ),
          new RegExp(`injected ${operation} ${suffix.replace('.', '\\.')}`),
        );
        assert.deepEqual(await readFile(paths.png), before[0]);
        assert.deepEqual(await readFile(paths.metadata), before[1]);
        assert.deepEqual(
          (await readdir(dirname(paths.png))).filter((entry) =>
            entry.startsWith('.returned-png-'),
          ),
          [],
        );
      }
    }
  });

  it('reports every rollback cleanup unlink failure and leaves a fail-closed recovery state', async () => {
    const cases = [
      {
        label: 'new final PNG',
        primaryRename: 4,
        matches: (path: string, paths: { png: string }) =>
          basename(path) === basename(paths.png),
      },
      {
        label: 'staged PNG',
        primaryRename: 1,
        matches: (path: string) => path.endsWith('png.stage'),
      },
      {
        label: 'staged metadata',
        primaryRename: 1,
        matches: (path: string) => path.endsWith('metadata.stage'),
      },
      {
        label: 'PNG backup placeholder',
        primaryRename: 1,
        matches: (path: string) => path.endsWith('png.backup'),
      },
      {
        label: 'metadata backup placeholder',
        primaryRename: 1,
        matches: (path: string) => path.endsWith('metadata.backup'),
      },
    ] as const;

    for (const fault of cases) {
      const setup = await tempMatcher();
      const original = result();
      await setup.updateMatcher(
        original,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      );
      const paths = returnedPngBaselinePaths(
        original.status.artifact.renderer,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      );
      const nodeFs = (
        await import('../../../../harness/editor/visual/matchReturnedPng.ts')
      ).nodeReturnedPngFileSystem;
      let renameCalls = 0;
      let unlinkInjected = false;
      const failingFs: ReturnedPngFileSystem = {
        ...nodeFs,
        async rename(from, to) {
          renameCalls += 1;
          if (renameCalls === fault.primaryRename) {
            throw new Error(`injected primary rename for ${fault.label}`);
          }
          await nodeFs.rename(from, to);
        },
        async unlink(path) {
          if (!unlinkInjected && fault.matches(path, paths)) {
            unlinkInjected = true;
            throw new Error(`injected rollback unlink ${fault.label}`);
          }
          await nodeFs.unlink(path);
        },
      };
      const failing = createReturnedPngMatcher({
        e2eRoot: setup.e2eRoot,
        fileSystem: failingFs,
        isUpdate: () => true,
      });
      await assert.rejects(
        failing(
          result(rgbaPng(200, () => [0, 255, 0, 255])),
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        (error: unknown) => {
          assert.ok(
            error instanceof AggregateError,
            `${fault.label}: ${String(error)}`,
          );
          assert.match(error.message, /rollback was incomplete/i);
          assert.match(String(error.errors[0]), /primary rename/);
          assert.match(String(error.errors[1]), /rollback unlink/);
          return true;
        },
      );
      assert.equal(unlinkInjected, true);
      await assert.rejects(
        setup.matcher(
          original,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        /transaction residue|partial baseline pair/i,
      );
    }
  });

  it('reports post-commit backup cleanup failure and makes residue fail closed', async () => {
    for (const suffix of ['png.backup', 'metadata.backup']) {
      const setup = await tempMatcher();
      const original = result();
      await setup.updateMatcher(
        original,
        WEB_TARGET,
        testExecution(WEB_TARGET),
        'capability-corpus',
        setup.specFile,
      );
      const nodeFs = (
        await import('../../../../harness/editor/visual/matchReturnedPng.ts')
      ).nodeReturnedPngFileSystem;
      let injected = false;
      const cleanupFailingFs: ReturnedPngFileSystem = {
        ...nodeFs,
        async unlink(path) {
          if (!injected && path.endsWith(suffix)) {
            injected = true;
            throw new Error(`injected backup cleanup ${suffix}`);
          }
          await nodeFs.unlink(path);
        },
      };
      const failing = createReturnedPngMatcher({
        e2eRoot: setup.e2eRoot,
        fileSystem: cleanupFailingFs,
        isUpdate: () => true,
      });
      const next = result(rgbaPng(200, () => [0, 255, 0, 255]));
      await assert.rejects(
        failing(
          next,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        /backup cleanup|cleanup incomplete/i,
      );
      await assert.rejects(
        setup.matcher(
          next,
          WEB_TARGET,
          testExecution(WEB_TARGET),
          'capability-corpus',
          setup.specFile,
        ),
        /transaction residue/i,
      );
    }
  });
});
