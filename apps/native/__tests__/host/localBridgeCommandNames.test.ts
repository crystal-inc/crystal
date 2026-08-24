/**
 * The bridge host must address its Rust commands the way Tauri routes them.
 *
 * A command defined by a PLUGIN lives at `plugin:<name>|<command>`. Invoking the
 * bare name reaches only the application's own handler, and Tauri answers
 * `Command local_bridge_start not found` — which reads like a missing
 * registration and is nothing of the kind. That shipped once: registration,
 * handler list and capability grants were all correct, and the only wrong thing
 * was the string the frontend passed.
 *
 * Nothing caught it because every other test mocks `invoke`, so a bare name and
 * a routed one are indistinguishable to them. This test looks at the string
 * itself, and pins it against the two files that have to agree with it — the
 * plugin's own registered name, and the capability grants, which use the same
 * prefix and would silently deny an otherwise-correct call.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

const host = read('../../src/host/localBridge.ts');
const rustPlugin = read('../../src-tauri/plugins/tauri-plugin-crystal-local-bridge/src/lib.rs');
const capabilities = read('../../src-tauri/capabilities/default.json');

/** The name the Rust side registers under, read rather than restated. */
function registeredPluginName(): string {
  const declared = /Builder::new\("([^"]+)"\)/.exec(rustPlugin);
  if (declared === null) throw new Error('the plugin no longer declares a name via Builder::new');
  return declared[1]!;
}

/** Every command the host invokes, as the literal string handed to `invoke`. */
function invokedCommands(): readonly string[] {
  return [...host.matchAll(/command\('([^']+)'\)/g)].map((match) => match[1]!);
}

describe('local bridge command routing', () => {
  it('invokes through the plugin prefix, not the bare command name', () => {
    // The prefix is built once in the host; assert the builder, since asserting
    // each call site would pass while the builder itself was wrong.
    expect(host).toContain(`\`plugin:\${BRIDGE_PLUGIN}|\${name}\``);
    expect(host).toMatch(/const BRIDGE_PLUGIN = '([^']+)'/);
  });

  it('uses the name the Rust plugin actually registers', () => {
    const declaredInHost = /const BRIDGE_PLUGIN = '([^']+)'/.exec(host)?.[1];
    expect(declaredInHost).toBe(registeredPluginName());
  });

  it('invokes at least the four commands the bridge needs', () => {
    expect(invokedCommands()).toEqual(
      expect.arrayContaining([
        'local_bridge_start',
        'local_bridge_stop',
        'local_bridge_issue_pairing_code',
        'local_bridge_send',
      ]),
    );
  });

  it('has a capability grant for every command it invokes', () => {
    const plugin = registeredPluginName();
    for (const invoked of invokedCommands()) {
      // Tauri's generated permission id is the command name in kebab-case,
      // prefixed with `allow-`, under the plugin's own namespace.
      const grant = `${plugin}:allow-${invoked.replace(/_/g, '-')}`;
      expect(capabilities, `no capability grant for ${invoked}`).toContain(grant);
    }
  });
});
