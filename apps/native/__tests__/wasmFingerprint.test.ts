import { execFile } from 'node:child_process';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const renderCoreRoot = resolve(process.cwd(), '../../packages/render-core');
const fixtures: string[] = [];
const measurementWrapper = `
export default async function createRenderCore() {
  return {
    _export_take_geometry() { return 0; },
    _measure_register_font() { return 0; },
    _measure_text_layout_metrics() { return 0; },
    _measure_text_layout_metrics_len() { return 0; },
    _measure_text_layout_snapshot() { return 0; },
    _measure_text_layout_snapshot_len() { return 0; },
  };
}
`;
const wrapperWithoutSnapshotLength = measurementWrapper.replace(
  '    _measure_text_layout_snapshot_len() { return 0; },\n',
  '',
);

afterEach(async () => {
  await Promise.all(
    fixtures
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('render-core WASM artifact fingerprint', () => {
  it('rebuilds after a source input changes and otherwise takes the fast path', async () => {
    const root = await createFixture();

    await ensureWasm(root);
    const firstStamp = await readFile(
      join(root, 'dist/.wasm-build-fingerprint'),
      'utf8',
    );
    expect(await buildCount(root)).toBe(1);

    await ensureWasm(root);
    expect(await buildCount(root)).toBe(1);
    expect(
      await readFile(join(root, 'dist/.wasm-build-fingerprint'), 'utf8'),
    ).toBe(firstStamp);

    await writeFile(join(root, 'src/lib.rs'), 'pub fn changed() {}\n');
    await ensureWasm(root);
    expect(await buildCount(root)).toBe(2);
    expect(
      await readFile(join(root, 'dist/.wasm-build-fingerprint'), 'utf8'),
    ).not.toBe(firstStamp);
  });

  it('treats the render-core build identity binder as a WASM input', async () => {
    const root = await createFixture();
    await ensureWasm(root);
    const firstStamp = await readFile(
      join(root, 'dist/.wasm-build-fingerprint'),
      'utf8',
    );

    await writeFile(
      join(root, 'build.rs'),
      'fn main() { println!("changed"); }\n',
    );
    await ensureWasm(root);

    expect(await buildCount(root)).toBe(2);
    expect(
      await readFile(join(root, 'dist/.wasm-build-fingerprint'), 'utf8'),
    ).not.toBe(firstStamp);
  });

  it('does not advance the fingerprint stamp when rebuilding fails', async () => {
    const root = await createFixture();
    await ensureWasm(root);
    const successfulStamp = await readFile(
      join(root, 'dist/.wasm-build-fingerprint'),
      'utf8',
    );

    await writeFile(join(root, 'src/lib.rs'), 'pub fn stale() {}\n');
    await writeFile(join(root, 'scripts/fake-build.sh'), 'exit 23\n');

    await expect(ensureWasm(root)).rejects.toMatchObject({ code: 23 });
    expect(
      await readFile(join(root, 'dist/.wasm-build-fingerprint'), 'utf8'),
    ).toBe(successfulStamp);
  });

  it('rebuilds corrupt cached artifacts and restores the same fingerprint', async () => {
    const root = await createFixture();
    await ensureWasm(root);
    const successfulStamp = await readFile(
      join(root, 'dist/.wasm-build-fingerprint'),
      'utf8',
    );
    await writeFile(
      join(root, 'dist/render_core.js'),
      wrapperWithoutSnapshotLength,
    );

    await ensureWasm(root);
    expect(await buildCount(root)).toBe(2);
    expect(await readFile(join(root, 'dist/render_core.js'), 'utf8')).toBe(
      measurementWrapper,
    );
    expect(
      await readFile(join(root, 'dist/.wasm-build-fingerprint'), 'utf8'),
    ).toBe(successfulStamp);
  });

  it('advances a rebuilt fingerprint only after the real measurement export verification passes', async () => {
    const root = await createFixture();
    await ensureWasm(root);
    const successfulStamp = await readFile(
      join(root, 'dist/.wasm-build-fingerprint'),
      'utf8',
    );
    await writeFile(join(root, 'src/lib.rs'), 'pub fn changed() {}\n');
    await writeFile(
      join(root, 'fixture/render_core.js'),
      wrapperWithoutSnapshotLength,
    );

    await expect(ensureWasm(root)).rejects.toMatchObject({
      stdout: expect.stringContaining(
        '_measure_text_layout_snapshot_len must be exported to JavaScript',
      ),
    });
    expect(await buildCount(root)).toBe(2);
    expect(
      await readFile(join(root, 'dist/.wasm-build-fingerprint'), 'utf8'),
    ).toBe(successfulStamp);

    await writeFile(join(root, 'fixture/render_core.js'), measurementWrapper);
    await ensureWasm(root);
    expect(await buildCount(root)).toBe(3);
    expect(
      await readFile(join(root, 'dist/.wasm-build-fingerprint'), 'utf8'),
    ).not.toBe(successfulStamp);
  });

  it('changes when a vendored path dependency source changes', async () => {
    const root = await createFixture();
    const vendorSource = join(root, 'vendor/dependency/src/lib.rs');
    const before = await fingerprint(root, {});

    await writeFile(vendorSource, 'pub fn vendored_changed() {}\n');

    expect(await fingerprint(root, {})).not.toBe(before);
  });

  it('rebuilds when the resolved toolchain version changes', async () => {
    const root = await createFixture();
    await ensureWasm(root);
    const firstStamp = await readFile(
      join(root, 'dist/.wasm-build-fingerprint'),
      'utf8',
    );

    await ensureWasm(root, { rustcVersion: 'rustc fixture 2' });

    expect(await buildCount(root)).toBe(2);
    expect(
      await readFile(join(root, 'dist/.wasm-build-fingerprint'), 'utf8'),
    ).not.toBe(firstStamp);
  });

  it('fails clearly when a required tool version cannot be discovered', async () => {
    const root = await createFixture();

    let failure: unknown;
    try {
      await execFileAsync(
        'bash',
        [join(root, 'scripts/wasm-input-fingerprint.sh')],
        {
          cwd: root,
          env: {
            PATH: '/usr/bin:/bin',
            RENDER_CORE_WASM_ROOT: root,
            RENDER_CORE_WASM_CARGO_VERSION: 'cargo fixture 1',
            RENDER_CORE_WASM_EMCC_VERSION: 'emcc fixture 1',
          },
        },
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeDefined();
    expect((failure as { stderr?: string }).stderr).toContain(
      'render-core fingerprint: rustc is unavailable',
    );
  });

  it('preserves an explicitly empty caller RUSTFLAGS value during a direct build', async () => {
    const root = await createFixture();
    const baseline = await fingerprint(root, { RUSTFLAGS: '' });
    const duringBuild = await fingerprint(root, {
      RENDER_CORE_WASM_INPUT_RUSTFLAGS: '',
      RUSTFLAGS: ' -Zemscripten-wasm-eh=no',
    });

    expect(duringBuild).toBe(baseline);
  });
});

async function createFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'crystal-wasm-fingerprint-'));
  fixtures.push(root);
  await mkdir(join(root, 'src'), { recursive: true });
  await mkdir(join(root, 'scripts'), { recursive: true });
  await mkdir(join(root, 'tests'), { recursive: true });
  await mkdir(join(root, 'fixture'), { recursive: true });
  await writeFile(join(root, 'package.json'), '{"type":"module"}\n');
  await writeFile(join(root, 'fixture/render_core.js'), measurementWrapper);
  await cp(
    join(renderCoreRoot, 'tests/wasm_measurement_exports.test.mjs'),
    join(root, 'tests/wasm_measurement_exports.test.mjs'),
  );
  await mkdir(join(root, 'dist'), { recursive: true });
  await mkdir(join(root, 'vendor/dependency/src'), { recursive: true });
  await writeFile(join(root, 'src/lib.rs'), 'pub fn initial() {}\n');
  await writeFile(
    join(root, 'Cargo.toml'),
    '[package]\nname = "fixture"\nversion = "0.0.0"\n',
  );
  await writeFile(join(root, 'Cargo.lock'), 'version = 4\n');
  await writeFile(join(root, 'build.rs'), 'fn main() {}\n');
  await writeFile(
    join(root, 'rust-toolchain.toml'),
    '[toolchain]\nchannel = "fixture"\n',
  );
  await writeFile(
    join(root, 'vendor/dependency/Cargo.toml'),
    '[package]\nname = "dependency"\nversion = "0.0.0"\n',
  );
  await writeFile(join(root, 'vendor/dependency/LICENSE'), 'fixture license\n');
  await writeFile(
    join(root, 'vendor/dependency/src/lib.rs'),
    'pub fn vendored() {}\n',
  );
  await writeFile(
    join(root, 'scripts/build-wasm.sh'),
    '# fixture build input\n',
  );
  await writeFile(
    join(root, 'scripts/fake-build.sh'),
    [
      'set -euo pipefail',
      'mkdir -p dist',
      'count=0',
      '[ ! -f build-count ] || count=$(cat build-count)',
      'printf "%s\\n" "$((count + 1))" > build-count',
      'cp fixture/render_core.js dist/render_core.js',
      'printf "wasm\\n" > dist/render_core.wasm',
      '',
    ].join('\n'),
  );
  await cp(
    join(renderCoreRoot, 'scripts/ensure-wasm.sh'),
    join(root, 'scripts/ensure-wasm.sh'),
  );
  await cp(
    join(renderCoreRoot, 'scripts/wasm-input-fingerprint.sh'),
    join(root, 'scripts/wasm-input-fingerprint.sh'),
  );
  return root;
}

async function ensureWasm(
  root: string,
  options: { rustcVersion?: string } = {},
): Promise<void> {
  await execFileAsync('bash', [join(root, 'scripts/ensure-wasm.sh')], {
    cwd: root,
    env: {
      ...process.env,
      RENDER_CORE_WASM_ROOT: root,
      RENDER_CORE_WASM_BUILD_SCRIPT: 'scripts/fake-build.sh',
      RENDER_CORE_WASM_RUSTC_VERSION: options.rustcVersion ?? 'rustc fixture 1',
      RENDER_CORE_WASM_CARGO_VERSION: 'cargo fixture 1',
      RENDER_CORE_WASM_EMCC_VERSION: 'emcc fixture 1',
    },
  });
}

async function buildCount(root: string): Promise<number> {
  return Number.parseInt(await readFile(join(root, 'build-count'), 'utf8'), 10);
}

async function fingerprint(
  root: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const { stdout } = await execFileAsync(
    'bash',
    [join(root, 'scripts/wasm-input-fingerprint.sh')],
    {
      cwd: root,
      env: {
        ...process.env,
        ...env,
        RENDER_CORE_WASM_ROOT: root,
        RENDER_CORE_WASM_RUSTC_VERSION: 'rustc fixture 1',
        RENDER_CORE_WASM_CARGO_VERSION: 'cargo fixture 1',
        RENDER_CORE_WASM_EMCC_VERSION: 'emcc fixture 1',
      },
    },
  );
  return stdout.trim();
}
