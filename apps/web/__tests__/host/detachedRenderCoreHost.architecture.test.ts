import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

function sourceFiles(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap(
    (entry) => {
      const relative = join(directory, entry.name);
      if (entry.isDirectory()) return sourceFiles(relative);
      return /\.(?:[cm]?[jt]sx?|rs)$/.test(entry.name) ? [relative] : [];
    },
  );
}

const buildScript = read('packages/render-core/scripts/build-wasm.sh');
const webLoader = read('apps/web/src/host/loadRenderCore.web.ts');
// The ABI is split across a module directory. `sourceFiles` uses `readdirSync`,
// so a future move fails at module load instead of silently auditing an empty
// string or reporting an unrelated missing-symbol assertion.
const wasmApi = sourceFiles('packages/render-core/src/wasm_api')
  .map(read)
  .join('\n');
const encodedExport = read(
  'packages/render-core/src/render/engine/export/encoded.rs',
);

describe('detached render-core host architecture', () => {
  it('exports every WASM function called by the web renderer loader', () => {
    const exportList = buildScript
      .split('\n')
      .find((line) => line.includes('-sEXPORTED_FUNCTIONS='));
    expect(exportList).toBeDefined();
    const exported = new Set(
      exportList!.match(/-sEXPORTED_FUNCTIONS=([^ ]+)/)![1]!.split(','),
    );
    const called = new Set(
      [...webLoader.matchAll(/module\.(_[A-Za-z0-9_]+)/g)].map(
        ([, name]) => name,
      ),
    );
    expect([...called].filter((name) => !exported.has(name))).toEqual([]);
  });

  it('stamps the artifact only after the completed WASM build with the fingerprint it was built from', () => {
    const fingerprint = buildScript.indexOf(
      'fingerprint=$(bash scripts/wasm-input-fingerprint.sh)',
    );
    const buildId = buildScript.indexOf(
      'export RENDER_CORE_BUILD_ID="$fingerprint"',
    );
    const cargoBuild = buildScript.indexOf('cargo "${cargo_build_args[@]}"');
    const releaseArgs = buildScript.indexOf(
      'cargo_build_args=(build --release',
    );
    expect(releaseArgs).toBeGreaterThan(-1);
    const publishWasm = buildScript.indexOf(
      'publish_artifact render_core.wasm',
    );
    const publishJs = buildScript.indexOf('publish_artifact render_core.js');
    const stampWrite = buildScript.indexOf(
      'printf \'%s\\n\' "$fingerprint" > "$stamp_tmp"',
    );

    // The fingerprint is computed once, BEFORE the build, so the compiled module
    // carries the identity of the exact inputs it was built from …
    expect(fingerprint).toBeGreaterThan(-1);
    expect(buildId).toBeGreaterThan(fingerprint);
    expect(cargoBuild).toBeGreaterThan(buildId);
    // … and the stamp lands only after the artifacts of that build were copied.
    expect(buildScript).toContain('cp "$OUT/$name" "$tmp"');
    expect(buildScript).toContain('mv "$tmp" "dist/$name"');
    expect(publishWasm).toBeGreaterThan(cargoBuild);
    expect(publishJs).toBeGreaterThan(publishWasm);
    expect(stampWrite).toBeGreaterThan(publishJs);
    expect(
      buildScript.split(
        'fingerprint=$(bash scripts/wasm-input-fingerprint.sh)',
      ),
    ).toHaveLength(2);
  });

  it('captures input RUSTFLAGS before adding the Emscripten-only flag', () => {
    const capture = buildScript.indexOf(
      'export RENDER_CORE_WASM_INPUT_RUSTFLAGS="${RUSTFLAGS:-}"',
    );
    const explicitCapture = buildScript.indexOf(
      'if [ "${RENDER_CORE_WASM_INPUT_RUSTFLAGS+x}" = x ]; then',
    );
    const emscriptenFlag = buildScript.indexOf(
      'export RUSTFLAGS="${RUSTFLAGS:-} -Zemscripten-wasm-eh=no -Cpanic=abort"',
    );
    expect(explicitCapture).toBeGreaterThan(-1);
    expect(capture).toBeGreaterThan(explicitCapture);
    expect(emscriptenFlag).toBeGreaterThan(capture);
  });

  it('adds exactly the three approved build and geometry ABI exports', () => {
    const exportList = buildScript
      .split('\n')
      .find((line) => line.includes('-sEXPORTED_FUNCTIONS='));
    expect(exportList).toBeDefined();
    const approved = [
      '_renderer_build_id',
      '_renderer_build_id_len',
      '_node_export_geometry',
    ];
    const addedAbiSymbols = exportList!
      .split(/[=, ]/)
      .filter((symbol) => approved.includes(symbol));
    expect(addedAbiSymbols).toEqual(approved);

    for (const symbol of [
      'fn renderer_build_id(',
      'fn renderer_build_id_len(',
      'fn node_export_geometry(',
    ]) {
      expect(wasmApi).toContain(symbol);
    }
  });

  it('routes encoded export through the shared scale-aware geometry method', () => {
    // Assert the route rather than the call formatting, which can wrap as the
    // argument list changes.
    expect(encodedExport).toContain('compute_node_export_geometry(');
    expect(encodedExport).not.toContain('export_bounds(&self.pool');
  });

  it('keeps the web adapter isolated and its test-only dependencies out of production', () => {
    const productionPaths = sourceFiles('apps/web/src');
    const production = productionPaths.map(read).join('\n');
    const detached = sourceFiles('apps/web/src/host/detached-renderer')
      .map(read)
      .join('\n');
    const packageJson = JSON.parse(read('apps/web/package.json')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };

    expect(
      production.match(/export async function loadRenderCore\(/g),
    ).toHaveLength(1);
    expect(detached).not.toMatch(/@repo\/product|nativeHost|createNativeHost/);
    expect(detached).not.toMatch(/appendChild\(|\.append\(/);
    expect(detached).not.toContain('Detached web renderer is unavailable');
    expect(detached).not.toMatch(
      /callerBuildId|identityOverride|buildIdOverride/,
    );
    expect(packageJson.dependencies['@repo/engine']).toBe('workspace:*');
    expect(packageJson.devDependencies['fast-check']).toBe('catalog:testing');
    expect(packageJson.dependencies).not.toHaveProperty('fast-check');
    expect(production).not.toMatch(/from ['"]fast-check['"]/);
  });

  it('owns one private shared browser candidate runtime and removes app-local copies', () => {
    const rendererPackage = JSON.parse(
      read('packages/renderer/package.json'),
    ) as {
      exports: Record<string, string>;
    };
    const sharedEntry =
      'packages/renderer/src/render-core/browserCandidateRuntime/index.ts';
    const webHost = read(
      'apps/web/src/host/detached-renderer/createDetachedRenderCoreHost.web.ts',
    );

    expect(
      rendererPackage.exports['./render-core/browserCandidateRuntime'],
    ).toBe('./src/render-core/browserCandidateRuntime/index.ts');
    expect(existsSync(join(root, sharedEntry))).toBe(true);
    expect(webHost).toContain(
      "from '@repo/renderer/render-core/browserCandidateRuntime'",
    );
    expect(
      existsSync(
        join(
          root,
          'apps/web/src/host/detached-renderer/candidateResourceDecoder.web.ts',
        ),
      ),
    ).toBe(false);
    expect(
      existsSync(
        join(
          root,
          'apps/web/src/host/detached-renderer/detachedPngComposer.web.ts',
        ),
      ),
    ).toBe(false);
    expect(sourceFiles('apps/native/src').map(read).join('\n')).not.toContain(
      'class CandidateResourceDeadlineError',
    );
  });

  it('forces Playwright through predev with a fresh server and keeps generated WASM untracked', () => {
    const config = read('apps/web/playwright.config.ts');
    expect(config).toContain(
      'command: `pnpm --filter web exec vite --mode e2e --host ${HOST} --port ${port} --strictPort`',
    );
    expect(config).toContain('const port = inheritedPort');
    const trackedDist = execFileSync(
      'git',
      ['ls-files', 'packages/render-core/dist'],
      {
        cwd: root,
        encoding: 'utf8',
      },
    ).trim();
    expect(trackedDist).toBe('');
  });

  it('keeps the real-WASM probe test-only and runtime-imported by the browser spec', () => {
    const production = sourceFiles('apps/web/src').map(read).join('\n');
    const spec = read('apps/web/e2e/detached-renderer-real-wasm.spec.ts');
    expect(production).not.toContain('detachedRendererProbe');
    expect(spec).toContain(
      "const probeUrl = ['/e2e/fixtures', 'detachedRendererProbe.ts'].join('/')",
    );
    expect(spec).not.toMatch(/^import .*detached-renderer-real-wasm\.probe/m);
  });
});
