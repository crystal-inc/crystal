import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const fingerprint = 'a'.repeat(64);

/** Run the real build orchestration with only the external compiler replaced. */
function runBuild(inputFlags?: string) {
  const directory = mkdtempSync(join(tmpdir(), 'crystal-wasm-build-identity-'));
  try {
    mkdirSync(join(directory, 'scripts'));
    mkdirSync(join(directory, 'bin'));
    copyFileSync(
      join(process.cwd(), '../../packages/render-core/scripts/build-wasm.sh'),
      join(directory, 'scripts/build-wasm.sh'),
    );
    writeFileSync(
      join(directory, 'scripts/wasm-input-fingerprint.sh'),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s' "\${RENDER_CORE_WASM_INPUT_RUSTFLAGS-UNSET}" > fingerprint-input-flags
printf '%s\\n' '${fingerprint}'
`,
    );
    writeFileSync(join(directory, 'bin/emcc'), '#!/usr/bin/env bash\nexit 0\n');
    writeFileSync(
      join(directory, 'bin/cargo'),
      `#!/usr/bin/env bash
set -euo pipefail
printf '%s' "\${RENDER_CORE_BUILD_ID-UNSET}" > compiled-build-id
printf '%s' "\${RENDER_CORE_WASM_INPUT_RUSTFLAGS-UNSET}" > compiled-input-flags
mkdir -p target/wasm32-unknown-emscripten/release
printf 'generated module' > target/wasm32-unknown-emscripten/release/render_core.js
printf 'generated wasm' > target/wasm32-unknown-emscripten/release/render_core.wasm
`,
    );
    for (const executable of ['emcc', 'cargo'])
      chmodSync(join(directory, 'bin', executable), 0o755);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${join(directory, 'bin')}:${process.env.PATH}`,
      RUSTFLAGS: 'caller-flags',
    };
    delete env.RENDER_CORE_BUILD_ID;
    delete env.RENDER_CORE_WASM_INPUT_RUSTFLAGS;
    if (inputFlags !== undefined)
      env.RENDER_CORE_WASM_INPUT_RUSTFLAGS = inputFlags;
    execFileSync('bash', ['scripts/build-wasm.sh'], {
      cwd: directory,
      env,
      stdio: 'pipe',
    });
    return {
      compiledBuildId: readFileSync(
        join(directory, 'compiled-build-id'),
        'utf8',
      ),
      stamp: readFileSync(
        join(directory, 'dist/.wasm-build-fingerprint'),
        'utf8',
      ).trim(),
      compiledFlags: readFileSync(
        join(directory, 'compiled-input-flags'),
        'utf8',
      ),
      fingerprintFlags: readFileSync(
        join(directory, 'fingerprint-input-flags'),
        'utf8',
      ),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('WASM build identity', () => {
  it('compiles the same input fingerprint that it publishes in the successful artifact stamp', () => {
    const result = runBuild();
    expect(result.compiledBuildId).toBe(fingerprint);
    expect(result.stamp).toBe(fingerprint);
    expect(result.compiledFlags).toBe('caller-flags');
    expect(result.fingerprintFlags).toBe('caller-flags');
  });

  it('preserves explicitly empty caller input flags for both compilation and fingerprinting', () => {
    const result = runBuild('');
    expect(result.compiledFlags).toBe('');
    expect(result.fingerprintFlags).toBe('');
  });
});
