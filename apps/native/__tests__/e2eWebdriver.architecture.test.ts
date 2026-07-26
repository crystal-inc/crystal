import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const nativeRoot = resolve(import.meta.dirname, '..');
const tauriRoot = resolve(nativeRoot, 'src-tauri');

describe('test-only embedded WebDriver', () => {
  it('keeps both E2E plugins optional, feature-gated, and absent by default', () => {
    const cargo = readFileSync(resolve(tauriRoot, 'Cargo.toml'), 'utf8');
    const lib = readFileSync(resolve(tauriRoot, 'src/lib.rs'), 'utf8');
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

    expect(cargo).toContain(
      'e2e-webdriver = ["dep:tauri-plugin-wdio-webdriver"]',
    );
    expect(cargo).toMatch(
      /e2e-native-pointer\s*=\s*\[\s*"e2e-webdriver",\s*"dep:tauri-plugin-glaze-e2e-native-pointer",?\s*\]/,
    );
    expect(cargo).toMatch(
      /tauri-plugin-wdio-webdriver\s*=\s*\{[^}]*version\s*=\s*"1"[^}]*optional\s*=\s*true[^}]*\}/,
    );
    expect(cargo).toMatch(
      /tauri-plugin-glaze-e2e-native-pointer\s*=\s*\{[^}]*path\s*=\s*"plugins\/tauri-plugin-glaze-e2e-native-pointer"[^}]*optional\s*=\s*true[^}]*\}/,
    );
    expect(cargo).toContain(
      'tauri = { version = "~2.11.5", features = ["macos-private-api"] }',
    );
    expect(cargo).not.toMatch(/default\s*=\s*\[[^\]]*"e2e-webdriver"/);
    expect(cargo).not.toMatch(/default\s*=\s*\[[^\]]*"e2e-native-pointer"/);
    expect(lib).toMatch(
      /#\[cfg\(feature = "e2e-webdriver"\)\][\s\S]*\.plugin\(tauri_plugin_wdio_webdriver::init\(\)\)/,
    );
    expect(lib).toMatch(
      /#\[cfg\(feature = "e2e-native-pointer"\)\][\s\S]*\.plugin\(tauri_plugin_glaze_e2e_native_pointer::init\(\)\)/,
    );
    for (const content of [defaultConfig, defaultCapability]) {
      expect(content).not.toContain('wdio-webdriver');
      expect(content).not.toContain('glaze-e2e-native-pointer');
    }
    expect(e2eConfig).toEqual({
      app: {
        withGlobalTauri: true,
        security: {
          capabilities: [
            {
              identifier: 'e2e-main',
              description: 'enables the E2E-only embedded WebDriver',
              windows: ['main'],
              permissions: [
                'core:default',
                'dialog:default',
                'fs:allow-write-file',
                'wdio-webdriver:default',
                'glaze-e2e-native-pointer:allow-capabilities',
                'glaze-e2e-native-pointer:allow-perform',
                'glaze-e2e-native-pointer:allow-release-all',
              ],
            },
          ],
        },
      },
    });
  });

  it('keeps the native-pointer plugin local to Rust and registers exact commands', () => {
    const pluginRoot = resolve(
      tauriRoot,
      'plugins/tauri-plugin-glaze-e2e-native-pointer',
    );
    const cargo = readFileSync(resolve(tauriRoot, 'Cargo.toml'), 'utf8');
    const pluginCargo = readFileSync(resolve(pluginRoot, 'Cargo.toml'), 'utf8');
    const build = readFileSync(resolve(pluginRoot, 'build.rs'), 'utf8');
    const lib = readFileSync(resolve(pluginRoot, 'src/lib.rs'), 'utf8');

    expect(cargo).toMatch(
      /\[workspace\][\s\S]*members\s*=\s*\[\s*"plugins\/tauri-plugin-glaze-e2e-native-pointer",?\s*\]/,
    );
    expect(pluginCargo).toContain(
      'name = "tauri-plugin-glaze-e2e-native-pointer"',
    );
    expect(pluginCargo).toContain(
      'links = "tauri-plugin-glaze-e2e-native-pointer"',
    );
    expect(build).toMatch(
      /const COMMANDS:\s*&\[&str\]\s*=\s*&\["capabilities",\s*"perform",\s*"release_all"\]/,
    );
    expect(lib).toContain('Builder::new("glaze-e2e-native-pointer")');
    expect(lib).toMatch(
      /tauri::generate_handler!\[[\s\S]*capabilities[\s\S]*perform[\s\S]*release_all[\s\S]*\]/,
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

    const removedIdentities = ['e2e-native-' + 'input', 'glaze-e2e-' + 'input'];
    for (const content of [cargo, lib, e2eConfig]) {
      for (const identity of removedIdentities) {
        expect(content).not.toContain(identity);
      }
    }
  });
});
