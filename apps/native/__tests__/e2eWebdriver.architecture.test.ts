import { existsSync, globSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const nativeRoot = resolve(import.meta.dirname, '..');
const tauriRoot = resolve(nativeRoot, 'src-tauri');

describe('test-only embedded WebDriver', () => {
  it('keeps the complete E2E plugin stack optional, feature-gated, and absent by default', () => {
    const cargo = readFileSync(resolve(tauriRoot, 'Cargo.toml'), 'utf8');
    const lib = readFileSync(resolve(tauriRoot, 'src/lib.rs'), 'utf8');
    const main = readFileSync(resolve(nativeRoot, 'src/main.tsx'), 'utf8');
    const packageJson: unknown = JSON.parse(
      readFileSync(resolve(nativeRoot, 'package.json'), 'utf8'),
    );
    const defaultConfig = readFileSync(
      resolve(tauriRoot, 'tauri.conf.json'),
      'utf8',
    );
    const defaultCapability = readFileSync(
      resolve(tauriRoot, 'capabilities/default.json'),
      'utf8',
    );
    const e2eConfig: unknown = JSON.parse(
      readFileSync(resolve(tauriRoot, 'tauri.e2e.conf.json'), 'utf8'),
    );

    expect(cargo).not.toMatch(/^e2e-webdriver\s*=/m);
    expect(cargo).toMatch(
      /tauri-plugin-wdio\s*=\s*\{[^}]*version\s*=\s*"=2\.0\.0-next\.1"[^}]*optional\s*=\s*true[^}]*\}/,
    );
    expect(cargo).toMatch(
      /e2e-runtime\s*=\s*\[\s*"render-core\/input-presentation-probe",\s*"objc2-quartz-core\/CABase",\s*"dep:objc2-screen-capture-kit",\s*"dep:tauri-plugin-wdio",\s*"dep:tauri-plugin-wdio-webdriver",\s*"dep:tauri-plugin-crystal-e2e-runtime",\s*"tauri-plugin-crystal-credentials\/e2e-memory-store",?\s*\]/,
    );
    expect(cargo).toMatch(
      /tauri-plugin-wdio-webdriver\s*=\s*\{[^}]*version\s*=\s*"=2\.0\.0-next\.1"[^}]*optional\s*=\s*true[^}]*\}/,
    );
    expect(cargo).toMatch(
      /tauri-plugin-crystal-e2e-runtime\s*=\s*\{[^}]*path\s*=\s*"plugins\/tauri-plugin-crystal-e2e-runtime"[^}]*optional\s*=\s*true[^}]*\}/,
    );
    for (const dependency of ['objc2-screen-capture-kit']) {
      expect(cargo).toMatch(
        new RegExp(
          `^${dependency}\\s*=\\s*\\{[^}]*optional\\s*=\\s*true[^}]*\\}`,
          'm',
        ),
      );
    }
    expect(
      readFileSync(resolve(tauriRoot, 'src/platform/macos/mod.rs'), 'utf8'),
    ).toMatch(
      /#\[cfg\(feature = "e2e-runtime"\)\]\s*pub mod own_window_capture;/,
    );
    const tauriDependency = cargo.match(/^tauri\s*=\s*\{[^}]*\}$/m)?.[0];
    expect(tauriDependency).toContain('version = "~2.13.0"');
    const tauriFeatures = tauriDependency?.match(
      /features\s*=\s*(\[[^\]]*\])/,
    )?.[1];
    expect(tauriFeatures).toBeDefined();
    expect((JSON.parse(tauriFeatures ?? '[]') as string[]).sort()).toEqual([
      'dynamic-acl',
      'macos-private-api',
      'protocol-asset',
    ]);
    expect(cargo).not.toMatch(/default\s*=\s*\[[^\]]*"e2e-runtime"/);
    // The in-memory credential store reaches only E2E builds: nothing else in
    // the app manifest may enable it, the dependency line included.
    expect(cargo.match(/e2e-memory-store/g)).toHaveLength(1);
    expect(
      readFileSync(
        resolve(
          tauriRoot,
          'plugins/tauri-plugin-crystal-credentials/Cargo.toml',
        ),
        'utf8',
      ),
    ).not.toMatch(/default\s*=\s*\[[^\]]*"e2e-memory-store"/);
    expect(lib).toMatch(
      /#\[cfg\(feature = "e2e-runtime"\)\][\s\S]*\.plugin\(tauri_plugin_wdio::init\(\)\)/,
    );
    expect(lib).toMatch(
      /#\[cfg\(feature = "e2e-runtime"\)\][\s\S]*\.plugin\(tauri_plugin_wdio_webdriver::init\(\)\)/,
    );
    expect(lib).toMatch(
      /#\[cfg\(feature = "e2e-runtime"\)\][\s\S]*\.plugin\(tauri_plugin_crystal_e2e_runtime::init\(\)\)/,
    );
    for (const content of [defaultConfig, defaultCapability]) {
      expect(content).not.toContain('"wdio:');
      expect(content).not.toContain('wdio-webdriver');
      expect(content).not.toContain('crystal-e2e-runtime');
      expect(content).not.toContain('"remote"');
    }
    expect(packageJson).toMatchObject({
      devDependencies: {
        '@wdio/tauri-plugin': '2.0.0-next.1',
      },
    });
    expect(main).toMatch(
      /import\.meta\.env\.MODE\s*===\s*['"]e2e['"][\s\S]*import\(['"]@wdio\/tauri-plugin['"]\)/,
    );
    expect(main).not.toMatch(/^import\s+['"]@wdio\/tauri-plugin['"]/m);
    expect(lib).toMatch(/config_mut\(\)[\s\S]*\.incognito\s*=\s*true/);
    expect(lib).toMatch(
      /any\(debug_assertions, feature = "e2e-runtime"\)[\s\S]*validate_runtime_identifier/,
    );
    expect(existsSync(resolve(tauriRoot, 'src/dev_runtime.rs'))).toBe(false);
    expect(existsSync(resolve(tauriRoot, 'src/e2e_runtime.rs'))).toBe(false);
    expect(e2eConfig).not.toHaveProperty('app.windows');
    expect(e2eConfig).toEqual({
      app: {
        withGlobalTauri: true,
        security: {
          capabilities: [
            'local-library',
            'windows-auth',
            'native-product',
            {
              identifier: 'e2e-main',
              description: 'enables the E2E-only embedded WebDriver',
              windows: ['main'],
              permissions: [
                'e2e-canvas',
                'e2e-local-app',
                'core:default',
                // The E2E list REPLACES the app's, so window dragging's grant is restated.
                'core:window:allow-start-dragging',
                'dialog:default',
                'deep-link:allow-get-current',
                'fs:allow-read-file',
                'fs:allow-write-file',
                // The E2E list REPLACES the app's, so provider sign-in's opener grant is restated.
                {
                  identifier: 'opener:allow-open-url',
                  allow: [{ url: 'https://*' }, { url: 'http://*' }],
                },
                'wdio:default',
                'wdio-webdriver:default',
                'crystal-e2e-runtime:allow-runtime-identity',
                'crystal-e2e-runtime:allow-capabilities',
                'crystal-e2e-runtime:allow-activate-main-window',
                'crystal-e2e-runtime:allow-perform',
                'crystal-e2e-runtime:allow-begin-held',
                'crystal-e2e-runtime:allow-release-all',
              ],
            },
            {
              identifier: 'e2e-local-live',
              description:
                'allows native canvas and test input on the local app',
              windows: ['main'],
              local: false,
              remote: { urls: ['http://localhost:5172/*'] },
              permissions: [
                'e2e-canvas',
                'core:default',
                'core:window:allow-start-dragging',
                'crystal-e2e-runtime:allow-runtime-identity',
                'crystal-e2e-runtime:allow-capabilities',
                'crystal-e2e-runtime:allow-activate-main-window',
                'crystal-e2e-runtime:allow-perform',
                'crystal-e2e-runtime:allow-begin-held',
                'crystal-e2e-runtime:allow-release-all',
              ],
            },
          ],
        },
      },
    });
  });

  it('packages shared product and E2E permissions directly from regular source files', () => {
    const build = readFileSync(resolve(tauriRoot, 'build.rs'), 'utf8');
    const pattern = build.match(/permissions_path_pattern\("([^"]+)"\)/)?.[1];
    expect(pattern).toBeDefined();
    const permissionFiles = globSync(pattern!, { cwd: tauriRoot });

    expect(permissionFiles).toEqual(
      expect.arrayContaining([
        'permissions/native-product.toml',
        'e2e-permissions/canvas.toml',
        'e2e-permissions/local-library.toml',
      ]),
    );
    for (const file of permissionFiles) {
      expect(lstatSync(resolve(tauriRoot, file)).isSymbolicLink(), file).toBe(
        false,
      );
    }
    expect(
      permissionFiles.filter((file) =>
        readFileSync(resolve(tauriRoot, file), 'utf8').includes(
          'identifier = "allow-native-product"',
        ),
      ),
    ).toEqual(['permissions/native-product.toml']);
  });

  it('loads app-command permissions only in the instrumented E2E build', () => {
    const build = readFileSync(resolve(tauriRoot, 'build.rs'), 'utf8');
    expect(build).toMatch(
      /if env::var_os\("CARGO_FEATURE_E2E_RUNTIME"\)\.is_some\(\)[\s\S]*permissions_path_pattern\("\*permissions\/\*\.toml"\)/,
    );
    expect(readFileSync(resolve(tauriRoot, 'build.rs'), 'utf8')).toMatch(
      /let library_commands[\s\S]*local_library_open/,
    );
    expect(
      readFileSync(
        resolve(tauriRoot, 'capabilities/local-library.json'),
        'utf8',
      ),
    ).not.toContain('local-library-test');
    const overlay = JSON.parse(
      readFileSync(resolve(tauriRoot, 'tauri.e2e.conf.json'), 'utf8'),
    );
    const remote = overlay.app.security.capabilities.find(
      (capability: { remote?: unknown }) => capability.remote,
    );
    expect(remote.permissions).toContain('e2e-canvas');
    expect(remote.permissions).not.toContain('e2e-local-app');
    expect(remote.permissions).not.toContain('fs:allow-write-file');
  });

  it('keeps the native E2E runtime local to Rust and registers exact commands', () => {
    const pluginRoot = resolve(
      tauriRoot,
      'plugins/tauri-plugin-crystal-e2e-runtime',
    );
    const cargo = readFileSync(resolve(tauriRoot, 'Cargo.toml'), 'utf8');
    const pluginCargo = readFileSync(resolve(pluginRoot, 'Cargo.toml'), 'utf8');
    const build = readFileSync(resolve(pluginRoot, 'build.rs'), 'utf8');
    const lib = readFileSync(resolve(pluginRoot, 'src/lib.rs'), 'utf8');

    expect(cargo).toMatch(
      /\[workspace\][\s\S]*?members\s*=\s*\[[^\]]*"plugins\/tauri-plugin-crystal-e2e-runtime"[^\]]*\]/,
    );
    expect(pluginCargo).toContain('name = "tauri-plugin-crystal-e2e-runtime"');
    expect(pluginCargo).toContain('links = "tauri-plugin-crystal-e2e-runtime"');
    expect(build).toMatch(
      /const COMMANDS:\s*&\[&str\]\s*=\s*&\[[\s\S]*"runtime_identity",[\s\S]*"capabilities",[\s\S]*"perform",[\s\S]*"release_all",?[\s\S]*\]/,
    );
    expect(lib).toContain('Builder::new("crystal-e2e-runtime")');
    expect(lib).toMatch(
      /tauri::generate_handler!\[[\s\S]*runtime::runtime_identity[\s\S]*capabilities[\s\S]*perform[\s\S]*release_all[\s\S]*\]/,
    );
    expect(lib).toMatch(
      /fn capabilities[\s\S]*Webview<R>[\s\S]*fn perform[\s\S]*Webview<R>[\s\S]*fn release_all[\s\S]*Webview<R>/,
    );
    expect(existsSync(resolve(pluginRoot, 'package.json'))).toBe(false);
  });

  it('contains no removed native-input plugin identity', () => {
    const cargo = readFileSync(resolve(tauriRoot, 'Cargo.toml'), 'utf8');
    const lib = readFileSync(resolve(tauriRoot, 'src/lib.rs'), 'utf8');
    const e2eConfig = readFileSync(
      resolve(tauriRoot, 'tauri.e2e.conf.json'),
      'utf8',
    );

    const removedIdentities = [
      'e2e-native-' + 'input',
      'crystal-e2e-' + 'input',
      'e2e-native-' + 'pointer',
      'crystal-e2e-native-' + 'pointer',
      'tauri-plugin-crystal-e2e-native-' + 'pointer',
    ];
    for (const content of [cargo, lib, e2eConfig]) {
      for (const identity of removedIdentities) {
        expect(content).not.toContain(identity);
      }
    }
  });
});
