import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const nativeRoot = process.cwd();
const rustCompositionRoot = readFileSync(
  join(nativeRoot, 'src-tauri/src/lib.rs'),
  'utf8',
);
const rustCommands = readFileSync(
  join(nativeRoot, 'src-tauri/src/commands.rs'),
  'utf8',
);
const appleHost = readFileSync(
  join(nativeRoot, 'src-tauri/src/platform/apple/host.rs'),
  'utf8',
);
const nativeTraceAdapter = readFileSync(
  join(nativeRoot, 'src-tauri/src/native_profile_trace.rs'),
  'utf8',
);
const renderTraceSink = readFileSync(
  join(nativeRoot, '../../packages/render-core/src/trace/sink.rs'),
  'utf8',
);
const invokeHandler = rustCompositionRoot.match(
  /\.invoke_handler\(tauri::generate_handler!\[([\s\S]*?)\]\)/,
)?.[1];
if (invokeHandler == null) {
  throw new Error('native invoke handler composition not found');
}
const productAppleHost = appleHost.slice(
  appleHost.indexOf('pub fn spawn_render_host('),
  appleHost.indexOf('/// Spawn a detached'),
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
  it('executes the v1 byte-compatibility and full v2 qualification contracts', () => {
    for (const testName of [
      'v1_records_remain_byte_compatible',
      'v2_session_start_persists_complete_frontend_and_native_qualification',
    ]) {
      const result = spawnSync(
        'cargo',
        ['test', '--manifest-path', join(pluginRoot, 'Cargo.toml'), testName],
        { encoding: 'utf8' },
      );
      expect(result.status, `${testName}\n${result.stderr}`).toBe(0);
      expect(result.stdout).toContain('test result: ok');
    }
  }, 60_000);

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
    expect(nativeHost).toContain('const trace = import.meta.env.DEV');
    expect(nativeHost.match(/new CanvasTraceRecorder\(/g)).toHaveLength(1);
    expect(nativeHost.match(/new CausalContextStore\(/g)).toHaveLength(1);
    expect(nativeHost).toContain('traceRecorder: trace.recorder');
    expect(nativeHost).toContain('causalContexts: trace.causalContexts');
    expect(nativeHost).toMatch(
      /createNativeProfileRecordingHost\([\s\S]*?trace,\s*\)/,
    );
  });

  it('exposes session operations without accepting a filesystem path', () => {
    expect(adapter).toContain('append(sessionId, ndjson)');
    expect(adapter).toContain('finish(sessionId, stop)');
    expect(adapter).toContain('startTrace(sessionId, context)');
    expect(adapter).toContain('heartbeat(sessionId, heartbeat)');
    expect(adapter).toContain('stopTrace(sessionId)');
    expect(adapter).not.toMatch(
      /(?:begin|append|finish|startTrace|heartbeat|stopTrace)\([^)]*\bpath\b/,
    );
  });

  it('composes native trace persistence and its exact commands only in debug builds', () => {
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*pub mod native_profile_trace;/,
    );
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*pub\(crate\) native_trace: Mutex<Option<NativeTraceControl>>/,
    );
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*pub\(crate\) native_watchdog: Mutex<Option<NativeTraceWatchdog>>/,
    );
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*pub\(crate\) native_profile_trace: Mutex<Option<NativeProfileTraceAdapter>>/,
    );
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*pub\(crate\) native_trace_lifecycle: Arc<Mutex<\(\)>>/,
    );
    expect(rustCompositionRoot).toContain(
      'tauri_plugin_crystal_dev_profile::coordinator(app.handle())',
    );
    expect(rustCompositionRoot).toContain('NativeProfileTraceAdapter::new');
    expect(rustCompositionRoot).toContain('NativeTraceRuntime::new');
    expect(rustCompositionRoot).toContain('runtime.control()');
    expect(rustCompositionRoot).toContain('NativeTraceWatchdog::spawn');
    expect(rustCompositionRoot).toContain('watchdog.shutdown()');
    expect(renderTraceSink).toContain('crystal-profile-watchdog');

    const commands = [
      'profile_trace_start',
      'profile_trace_heartbeat',
      'profile_trace_stop',
    ];
    expect(
      [...invokeHandler.matchAll(/commands::(profile_trace_\w+)/g)].map(
        (match) => match[1],
      ),
    ).toEqual(commands);
    for (const command of commands) {
      expect(
        rustCommands.match(new RegExp(`pub async fn ${command}\\b`, 'g')),
      ).toHaveLength(1);
      expect(rustCommands).toMatch(
        new RegExp(
          `#\\[cfg\\(debug_assertions\\)\\]\\s*#\\[tauri::command\\]\\s*pub async fn ${command}\\b`,
        ),
      );
      expect(
        invokeHandler.match(new RegExp(`commands::${command},`, 'g')),
      ).toHaveLength(1);
      expect(invokeHandler).toMatch(
        new RegExp(`#\\[cfg\\(debug_assertions\\)\\]\\s*commands::${command},`),
      );
    }
    expect(rustCommands).not.toMatch(
      /profile_trace_(?:start|heartbeat|stop)\([^)]*\bpath\b/,
    );
    expect(
      rustCommands.match(/let _lifecycle = lifecycle\s*\.lock\(\)/g),
    ).toHaveLength(3);

    expect(appleHost).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*trace: Option<NativeTraceRuntime>/,
    );
    expect(
      productAppleHost.match(/RenderHost::spawn_with_trace\(/g),
    ).toHaveLength(1);
    expect(productAppleHost.match(/RenderHost::spawn\(/g)).toHaveLength(2);
    expect(productAppleHost).toMatch(
      /Some\(trace\) => RenderHost::spawn_with_trace\(build, config, trace\),\s*None => RenderHost::spawn\(build, config\)/,
    );
    expect(rustCompositionRoot).toMatch(
      /#\[cfg\(debug_assertions\)\]\s*Some\(runtime\)/,
    );
    expect(productAppleHost).toMatch(
      /#\[cfg\(not\(debug_assertions\)\)\]\s*\{\s*RenderHost::spawn\(build, config\)\s*\}/,
    );
    expect(nativeTraceAdapter).toContain('mpsc::sync_channel');
    expect(nativeTraceAdapter).toContain('compare_exchange_weak');
    expect(nativeTraceAdapter).toContain('.try_lock()');
    expect(nativeTraceAdapter).toContain('.try_send(');
    expect(nativeTraceAdapter).not.toContain('.send(WorkerMessage::Batch');
  });
});
