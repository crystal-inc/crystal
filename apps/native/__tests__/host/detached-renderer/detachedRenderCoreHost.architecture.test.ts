import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_PROGRAM_NOT_DRAWN_REASON } from '@repo/renderer/render-core/channels/scenePrograms';

const root = resolve(process.cwd(), '../..');
const read = (path: string): string =>
  readFileSync(resolve(root, path), 'utf8');

describe('native detached render-core architecture', () => {
  it('registers exactly the fifteen detached commands and keeps them off the visible host', () => {
    const fixture = JSON.parse(
      read('apps/native/fixtures/detached-renderer-wire-v2.json'),
    ) as { commands: string[] };
    const lib = read('apps/native/src-tauri/src/lib.rs');
    const commands = read(
      'apps/native/src-tauri/src/detached_renderer/commands.rs',
    );

    expect(fixture.commands).toHaveLength(15);
    for (const command of fixture.commands) {
      expect(lib).toContain(`detached_renderer::${command}`);
      expect(commands).toContain(`fn ${command}(`);
    }
    expect(commands).toContain(
      'detached_sessions_for_app_state(state.inner())',
    );
    expect(commands).not.toContain(
      'detached_sessions_for_boundary(state.inner())',
    );
    expect(commands).toContain("Result<&'a [u8], String>");
    expect(commands).toContain('InvokeBody::Raw(bytes) => Ok(bytes)');
    expect(commands).not.toContain(
      'InvokeBody::Raw(bytes) => Ok(bytes.clone())',
    );
    expect(commands).not.toContain('.to_vec()');
    expect(commands).not.toContain('state.host');
    expect(commands).not.toContain('register_asset(');
  });

  it('bounds a refused program reason exactly as the TypeScript side does', () => {
    const registry = read(
      'apps/native/src-tauri/src/detached_renderer/registry.rs',
    );
    const declared =
      /pub\(crate\) const MAX_PROGRAM_REFUSAL_REASON_CHARS: usize = (\d+);/.exec(
        registry,
      );
    expect(
      declared,
      'MAX_PROGRAM_REFUSAL_REASON_CHARS declaration',
    ).not.toBeNull();
    expect(Number(declared![1])).toBe(MAX_PROGRAM_NOT_DRAWN_REASON);
  });

  it('owns offscreen construction in render-core and drains on window and process exit', () => {
    const frameTarget = read(
      'packages/render-core/src/native_api/frame_target.rs',
    );
    const appleHost = read('apps/native/src-tauri/src/platform/apple/host.rs');
    const lib = read('apps/native/src-tauri/src/lib.rs');

    expect(frameTarget).toContain(
      'pub fn build_metal(width: i32, height: i32)',
    );
    expect(appleHost).toContain('|| OffscreenTarget::build_metal(1, 1)');
    expect(appleHost).toContain('render_drive: RenderDrivePolicy::Explicit');
    expect(lib.match(/shutdown_all\(\)/g)).toHaveLength(2);
    expect(lib).toContain('label == "main"');
    expect(lib).toContain('handle_detached_window_event(');
    expect(lib).toContain('tauri::WindowEvent::Destroyed');
    expect(lib).toContain('tauri::RunEvent::Exit');
  });

  it('uses the one renderer-private decoder/compositor and its own export transport', () => {
    const adapter = read(
      'apps/native/src/host/detached-renderer/createDetachedRenderCoreHost.native.ts',
    );
    const webAdapter = read(
      'apps/web/src/host/detached-renderer/createDetachedRenderCoreHost.web.ts',
    );

    for (const source of [adapter, webAdapter]) {
      expect(source).toContain(
        "from '@repo/renderer/render-core/browserCandidateRuntime'",
      );
    }
    // The detached session's export is one round-trip IPC call, so it supplies
    // its own transport to the shared channel factory rather than reusing
    // either bundled transport.
    expect(adapter).toContain('createExportChannel(');
    expect(adapter).not.toContain('createRenderCoreExportChannel(');
    expect(adapter).not.toContain('NativeExportTransport');
    expect(adapter).not.toMatch(
      /parsePngDimensions|parseJpegDimensions|rectanglesOverlap/,
    );
    expect(() =>
      read(
        'apps/native/src/host/detached-renderer/candidateResourceDecoder.native.ts',
      ),
    ).toThrow();
    expect(() =>
      read(
        'apps/native/src/host/detached-renderer/detachedPngComposer.native.ts',
      ),
    ).toThrow();
  });
});
