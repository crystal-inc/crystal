import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');
const packageJson = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
) as { scripts: Record<string, string> };
const rootPackageJson = JSON.parse(
  readFileSync(join(process.cwd(), '../../package.json'), 'utf8'),
) as { scripts: Record<string, string> };
const turboJson = JSON.parse(
  readFileSync(join(process.cwd(), '../../turbo.json'), 'utf8'),
) as {
  tasks: Record<string, { cache?: boolean; dependsOn?: string[]; env?: string[] }>;
};

describe('native composition root', () => {
  it('imports the product and installs the native host before rendering', () => {
    expect(source).toContain("from '@repo/product/ProductApp'");
    expect(source).toContain('installClientHost(createNativeHost({ os: nativeOs }))');
    expect(
      source.indexOf('installClientHost(createNativeHost({ os: nativeOs }))'),
    ).toBeLessThan(source.indexOf('createRoot('));
  });

  it.each(['dev:macos', 'dev:ios', 'build:macos', 'build:ios'])(
    '%s ensures the render-core WASM artifact before Vite starts',
    (script) => {
      expect(packageJson.scripts[`pre${script}`]).toBe('pnpm prepare:wasm');
      expect(packageJson.scripts['prepare:wasm']).toContain('@repo/render-core ensure:wasm');
    },
  );

  it.each(['dev:macos', 'dev:ios', 'build:macos', 'build:ios'])(
    'Turbo makes %s depend on the render-core WASM artifact',
    (task) => {
      expect(turboJson.tasks[task]?.dependsOn ?? []).toContain(
        '@repo/render-core#ensure:wasm',
      );
    },
  );

  it.each(['macos', 'ios'])('routes the root native %s build through Turbo', (os) => {
    expect(rootPackageJson.scripts[`native:build:${os}`]).toBe(
      `turbo run native#build:${os}`,
    );
  });

  it('does not cache runtime WASM validation or native build consumers', () => {
    expect(turboJson.tasks['build:wasm']?.cache).toBe(false);
    expect(turboJson.tasks['ensure:wasm']?.cache).toBe(false);
    expect(turboJson.tasks['build:wasm']?.env).toContain('RUSTFLAGS');
    expect(turboJson.tasks['ensure:wasm']?.env).toContain('RUSTFLAGS');
    expect(turboJson.tasks['build:macos']?.cache).toBe(false);
    expect(turboJson.tasks['build:ios']?.cache).toBe(false);
  });

  it('uses fingerprint validation instead of an unconditional WASM build for web dev', () => {
    const dependencies = turboJson.tasks['web#dev']?.dependsOn ?? [];
    expect(dependencies).toContain('@repo/render-core#ensure:wasm');
    expect(dependencies).not.toContain('@repo/render-core#build:wasm');
  });
});
