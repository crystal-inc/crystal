import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(process.cwd(), '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

function sourceFiles(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(relative);
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [relative] : [];
  });
}

const buildScript = read('packages/render-core/scripts/build-wasm.sh');
const wasmApiRoot = 'packages/render-core/src/wasm_api';
const wasmApi = readdirSync(join(root, wasmApiRoot))
  .filter((name) => name.endsWith('.rs'))
  .sort()
  .map((name) => read(join(wasmApiRoot, name)))
  .join('\n');
const encodedExport = read(
  'packages/render-core/src/render/engine/export/encoded.rs',
);

describe('detached render-core host architecture', () => {
  it('binds one pre-build fingerprint into the compiled module and stamp', () => {
    const fingerprint = buildScript.indexOf(
      'fingerprint=$(bash scripts/wasm-input-fingerprint.sh)',
    );
    const buildIdExport = buildScript.indexOf(
      'export RENDER_CORE_BUILD_ID="$fingerprint"',
    );
    const cargoBuild = buildScript.indexOf('cargo build --release');
    const stampWrite = buildScript.indexOf(
      "printf '%s\\n' \"$fingerprint\" > \"$stamp_tmp\"",
    );

    expect(fingerprint).toBeGreaterThan(-1);
    expect(buildIdExport).toBeGreaterThan(fingerprint);
    expect(cargoBuild).toBeGreaterThan(buildIdExport);
    expect(stampWrite).toBeGreaterThan(cargoBuild);
    expect(buildScript.match(/wasm-input-fingerprint\.sh/g)).toHaveLength(1);
  });

  it('preserves an explicitly empty input RUSTFLAGS value', () => {
    expect(buildScript).toContain(
      'if [ "${RENDER_CORE_WASM_INPUT_RUSTFLAGS+x}" = x ]; then',
    );
    expect(buildScript).not.toContain(
      'RENDER_CORE_WASM_INPUT_RUSTFLAGS=${RENDER_CORE_WASM_INPUT_RUSTFLAGS:-',
    );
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
    expect(encodedExport).toContain(
      'compute_node_export_geometry(&self.pool, &self.modifiers, id, scale, contents_only)',
    );
    expect(encodedExport).toContain(
      'compute_node_export_geometry(pool, modifiers, id, scale, contents_only)?',
    );
    expect(encodedExport).not.toContain(
      'export_bounds(&self.pool, &self.modifiers, id, contents_only)',
    );
  });

  it('keeps the web adapter isolated and its test-only dependencies out of production', () => {
    const productionPaths = sourceFiles('apps/web/src');
    const production = productionPaths.map(read).join('\n');
    const detached = sourceFiles('apps/web/src/host/detached-renderer').map(read).join('\n');
    const packageJson = JSON.parse(read('apps/web/package.json')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };

    expect(production.match(/export async function loadRenderCore\(/g)).toHaveLength(1);
    expect(detached).not.toMatch(/@repo\/product|nativeHost|createNativeHost/);
    expect(detached).not.toMatch(/appendChild\(|\.append\(/);
    expect(detached).not.toContain('Detached web renderer is unavailable');
    expect(detached).not.toMatch(/callerBuildId|identityOverride|buildIdOverride/);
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

  it('prepares WASM before Playwright and owns a fresh server with generated WASM untracked', async () => {
    const { default: config } = await import('../../playwright.config');
    const server = config.webServer;
    if (!server || Array.isArray(server)) throw new Error('Expected one owned web server');
    expect(server.command).toMatch(
      /^pnpm --filter web exec vite --mode e2e --host 127\.0\.0\.1 --port \d+ --strictPort$/,
    );
    expect(server.reuseExistingServer ?? false).toBe(false);
    const packageJson = JSON.parse(read('apps/web/package.json')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['prepare:web']).toContain('pnpm prepare:wasm');
    expect(packageJson.scripts['prepare:web']).toContain('scripts/ensure-links.sh');
    for (const hook of ['pretest:e2e', 'pretest:gates']) {
      expect(packageJson.scripts[hook]).toBe('pnpm prepare:web');
    }
    const trackedDist = execFileSync('git', ['ls-files', 'packages/render-core/dist'], {
      cwd: root,
      encoding: 'utf8',
    }).trim();
    expect(trackedDist).toBe('');
  });

  it('keeps the real-WASM probe test-only and runtime-imported by the browser spec', () => {
    const production = sourceFiles('apps/web/src').map(read).join('\n');
    const spec = read('apps/web/e2e/detached-renderer-real-wasm.spec.ts');
    expect(production).not.toContain('detachedRendererProbe');
    expect(spec).toContain("const probeUrl = ['/e2e/fixtures', 'detachedRendererProbe.ts'].join('/')");
    expect(spec).not.toMatch(/^import .*detached-renderer-real-wasm\.probe/m);
  });
});
