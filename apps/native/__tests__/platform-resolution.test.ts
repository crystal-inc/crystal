import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvedPlatformProbe } from '@/platform/probe';
import { nativePlatformTarget } from '../nativeResolution';
import { nativeDevServer } from '../scripts/dev/devFrontend';

declare const __NATIVE_PLATFORM_PROBE__: 'tauri';

describe('native platform resolution', () => {
  it('uses one Tauri target for every native operating system', () => {
    expect(nativePlatformTarget).toEqual({ host: 'tauri' });
  });

  it('keeps the fixed Vite port synchronized with the Tauri dev URL', () => {
    const tauriConfig = JSON.parse(
      readFileSync(join(process.cwd(), 'src-tauri/tauri.conf.json'), 'utf8'),
    ) as {
      app: {
        security: { assetProtocol: { enable: boolean; scope: string[] } };
      };
      build: { devUrl: string };
    };

    expect(nativeDevServer).toEqual({
      host: 'localhost',
      port: 5172,
      strictPort: true,
    });
    expect(tauriConfig.build.devUrl).toBe(
      `http://${nativeDevServer.host}:${nativeDevServer.port}`,
    );
    expect(tauriConfig.app.security.assetProtocol).toEqual({
      enable: true,
      scope: [],
    });
  });

  it('builds Tauri with the asset protocol enabled', () => {
    const nativeManifest = readFileSync(
      join(process.cwd(), 'src-tauri/Cargo.toml'),
      'utf8',
    );
    const tauriDependency = nativeManifest.match(
      /^tauri\s*=\s*\{[^}]*\}$/m,
    )?.[0];

    expect(tauriDependency).toContain('"protocol-asset"');
  });

  it('allows native window dragging in normal and E2E builds', () => {
    const capability = JSON.parse(
      readFileSync(
        join(process.cwd(), 'src-tauri/capabilities/default.json'),
        'utf8',
      ),
    ) as { permissions: string[] };

    expect(capability.permissions).toContain(
      'core:window:allow-start-dragging',
    );
    const e2e = JSON.parse(
      readFileSync(
        join(process.cwd(), 'src-tauri/tauri.e2e.conf.json'),
        'utf8',
      ),
    );
    for (const scopedCapability of e2e.app.security.capabilities) {
      if (typeof scopedCapability === 'string') continue;
      expect(scopedCapability.permissions).toContain(
        'core:window:allow-start-dragging',
      );
    }
  });

  it('allows files selected by the native dialog to be read lazily', () => {
    const capability = JSON.parse(
      readFileSync(
        join(process.cwd(), 'src-tauri/capabilities/default.json'),
        'utf8',
      ),
    ) as { permissions: string[] };

    expect(capability.permissions).toContain('fs:allow-read-file');
  });

  it('selects the target-specific probe from an extensionless platform import', () => {
    expect(resolvedPlatformProbe).toBe(__NATIVE_PLATFORM_PROBE__);
  });
});
