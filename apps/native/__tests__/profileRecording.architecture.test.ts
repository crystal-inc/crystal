import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const nativeRoot = process.cwd();
const rustCompositionRoot = readFileSync(
  join(nativeRoot, 'src-tauri/src/lib.rs'),
  'utf8',
);
const cargoManifest = readFileSync(
  join(nativeRoot, 'src-tauri/Cargo.toml'),
  'utf8',
);
const defaultCapability = readFileSync(
  join(nativeRoot, 'src-tauri/capabilities/default.json'),
  'utf8',
);
const pluginRoot = join(
  nativeRoot,
  'src-tauri/plugins/tauri-plugin-crystal-dev-profile',
);
const pluginBuild = readFileSync(join(pluginRoot, 'build.rs'), 'utf8');
const pluginManifest = readFileSync(join(pluginRoot, 'Cargo.toml'), 'utf8');
const pluginSource = readFileSync(join(pluginRoot, 'src/lib.rs'), 'utf8');
const developmentCapability = JSON.parse(
  readFileSync(join(pluginRoot, 'capabilities/development.json'), 'utf8'),
) as { permissions: string[] };
const nativeHost = readFileSync(
  join(nativeRoot, 'src/host/createNativeHost.ts'),
  'utf8',
);
const adapter = readFileSync(
  join(nativeRoot, 'src/host/profileRecording.ts'),
  'utf8',
);

describe('native debug profile recording boundary', () => {
  it('registers the dedicated Tauri plugin only in debug builds', () => {
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*let builder = builder\.plugin\(tauri_plugin_crystal_dev_profile::init\(\)\);/,
    );
    expect(
      rustCompositionRoot.match(
        /\.plugin\(tauri_plugin_crystal_dev_profile::init\(\)\)/g,
      ),
    ).toHaveLength(1);
    expect(cargoManifest).toContain(
      'tauri-plugin-crystal-dev-profile = { path = "plugins/tauri-plugin-crystal-dev-profile" }',
    );
    expect(pluginManifest).toContain(
      'links = "tauri-plugin-crystal-dev-profile"',
    );
  });

  it('generates and installs debug-only ACL entries for every plugin command', () => {
    expect(pluginBuild).toContain(
      'const COMMANDS: &[&str] = &["begin", "append", "finish"]',
    );
    expect(pluginSource).toContain(
      'app.add_capability(include_str!("../capabilities/development.json"))?',
    );
    expect(cargoManifest).toContain('"dynamic-acl"');
    expect(defaultCapability).not.toContain('crystal-dev-profile');
    expect(developmentCapability.permissions).toEqual([
      'crystal-dev-profile:allow-begin',
      'crystal-dev-profile:allow-append',
      'crystal-dev-profile:allow-finish',
    ]);
  });

  it('keeps one exact public coordinator surface without a path escape hatch', () => {
    expect(pluginSource).toMatch(/pub struct ProfileSessionCoordinator/);
    expect(pluginSource).toMatch(
      /pub fn coordinator<R: Runtime>\(app: &AppHandle<R>\) -> ProfileSessionCoordinator/,
    );

    const publicCoordinatorMethods = [
      ...pluginSource.matchAll(/\s+pub fn (\w+)\s*\(\s*&self[^)]*\)/g),
    ].map((match) => match[1]);
    expect(publicCoordinatorMethods).toEqual([
      'is_active',
      'active_session_id',
      'append_native_ndjson',
      'persistence_health',
    ]);
    expect(pluginSource).not.toMatch(/pub fn \w+\([^)]*(?:path|directory)/);
    expect(pluginSource).not.toMatch(/pub fn (?:set_path|set_directory)/);
  });

  it('adds the host capability only behind the direct Vite DEV gate', () => {
    expect(nativeHost).toContain('...(import.meta.env.DEV');
    expect(nativeHost).toContain(
      'profileRecording: createNativeProfileRecordingHost',
    );
  });

  it('exposes session operations without accepting a filesystem path', () => {
    expect(adapter).toContain('append(sessionId, ndjson)');
    expect(adapter).toContain('finish(sessionId, stop)');
    expect(adapter).not.toMatch(/(?:begin|append|finish)\([^)]*\bpath\b/);
  });
});
