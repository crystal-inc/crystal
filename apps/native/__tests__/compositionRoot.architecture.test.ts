import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const source = readFileSync(join(process.cwd(), 'src/main.tsx'), 'utf8');
const productCompositionSource = readFileSync(
  join(process.cwd(), 'src/productComposition.ts'),
  'utf8',
);
const renderHostSource = readFileSync(
  join(process.cwd(), 'src/host/tauriRenderCoreHost.ts'),
  'utf8',
);
const nativeLibSource = readFileSync(
  join(process.cwd(), 'src-tauri/src/lib.rs'),
  'utf8',
);
const tsconfig = JSON.parse(
  readFileSync(join(process.cwd(), 'tsconfig.json'), 'utf8'),
) as { references: Array<{ path: string }> };
const appTsconfig = JSON.parse(
  readFileSync(join(process.cwd(), 'tsconfig.app.json'), 'utf8'),
) as {
  compilerOptions: {
    moduleSuffixes?: string[];
    paths?: Record<string, string[]>;
  };
};
const nodeTsconfig = JSON.parse(
  readFileSync(join(process.cwd(), 'tsconfig.node.json'), 'utf8'),
) as {
  compilerOptions: { tsBuildInfoFile?: string };
  include?: string[];
};
const packageJson = JSON.parse(
  readFileSync(join(process.cwd(), 'package.json'), 'utf8'),
) as { scripts: Record<string, string> };
const rootPackageJson = JSON.parse(
  readFileSync(join(process.cwd(), '../../package.json'), 'utf8'),
) as { scripts: Record<string, string> };
const turboJson = JSON.parse(
  readFileSync(join(process.cwd(), '../../turbo.json'), 'utf8'),
) as {
  tasks: Record<
    string,
    {
      cache?: boolean;
      dependsOn?: string[];
      env?: string[];
      inputs?: string[];
      outputs?: string[];
      persistent?: boolean;
    }
  >;
};

describe('native composition root', () => {
  it('registers managed tool and helper state before admitting device startup', () => {
    const tools = nativeLibSource.indexOf('app.manage(provider_tools.clone())');
    const createHelper = nativeLibSource.indexOf(
      'let local_ai = local_ai::LocalAiProcessState::new(',
    );
    const restoreAgents = nativeLibSource.indexOf(
      'local_ai.restore_installed_agents(installed_agents)',
    );
    const helper = nativeLibSource.indexOf('app.manage(local_ai)');
    const startup = nativeLibSource.indexOf(
      'app.manage(startup::DeviceStartupState::default())',
    );
    expect(tools).toBeGreaterThanOrEqual(0);
    expect(createHelper).toBeGreaterThan(tools);
    expect(restoreAgents).toBeGreaterThan(createHelper);
    expect(helper).toBeGreaterThan(restoreAgents);
    expect(startup).toBeGreaterThan(helper);
  });

  it('imports the product and installs the native host before rendering', () => {
    expect(source).toContain("from '@repo/product/ProductApp'");
    const module = ts.createSourceFile(
      'main.tsx',
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const calls: ts.CallExpression[] = [];
    const bindings = new Map<string, ts.Expression>();
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) calls.push(node);
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer
      )
        bindings.set(node.name.text, node.initializer);
      ts.forEachChild(node, visit);
    };
    visit(module);
    const namedCalls = (name: string) =>
      calls.filter(
        (call) =>
          ts.isIdentifier(call.expression) && call.expression.text === name,
      );
    const installs = namedCalls('installClientHost');
    const roots = namedCalls('createRoot');
    expect(installs).toHaveLength(1);
    expect(roots).toHaveLength(1);
    const argument = installs[0]!.arguments[0]!;
    const host = ts.isIdentifier(argument)
      ? bindings.get(argument.text)
      : argument;
    expect(
      host && ts.isCallExpression(host) && host.expression.getText(module),
    ).toBe('createNativeHost');
    expect(host!.pos).toBeLessThan(installs[0]!.end);
    expect(installs[0]!.end).toBeLessThan(roots[0]!.pos);
    expect(source).toContain('<ProductApp composition={composition} />');
    expect(source).toMatch(/\?\?\s*nativeProductComposition;/);
    expect(source).not.toContain('@native-target');
  });

  it('owns a typed product composition even before Tauri-only screens exist', () => {
    expect(productCompositionSource).toMatch(
      /import type \{[^}]*\bProductComposition\b[^}]*\}/,
    );
    expect(productCompositionSource).toContain('satisfies ProductComposition');
    expect(productCompositionSource).toMatch(/screens:\s*\{\s*\}/);
  });

  it('uses one TypeScript project for every Tauri operating system', () => {
    expect(tsconfig.references).toEqual([
      { path: './tsconfig.app.json' },
      { path: './tsconfig.node.json' },
    ]);
    expect(appTsconfig.compilerOptions.moduleSuffixes).toEqual(['.tauri', '']);
    expect(appTsconfig.compilerOptions.paths).not.toHaveProperty(
      '@native-target',
    );
    expect(nodeTsconfig.compilerOptions.tsBuildInfoFile).toBe(
      './node_modules/.tmp/tsconfig.node.tsbuildinfo',
    );
    expect(nodeTsconfig.include).toContain('scripts/**/*.ts');
    expect(existsSync(join(process.cwd(), 'tsconfig.node.tsbuildinfo'))).toBe(
      false,
    );
    expect(existsSync(join(process.cwd(), 'tsconfig.macos.json'))).toBe(false);
    expect(existsSync(join(process.cwd(), 'tsconfig.ios.json'))).toBe(false);
  });

  it('does not maintain JavaScript target identity files', () => {
    for (const os of ['android', 'ios', 'linux', 'macos', 'windows']) {
      expect(existsSync(join(process.cwd(), `src/target.${os}.ts`))).toBe(
        false,
      );
    }
  });

  it('models host shutdown as a terminal state without a generation counter', () => {
    // Identifiers only: the camera scene-reset stamp's wire header is not a host counter.
    const module = ts.createSourceFile(
      'tauriRenderCoreHost.ts',
      renderHostSource,
      ts.ScriptTarget.Latest,
      true,
    );
    const identifiers = new Set<string>();
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) identifiers.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(module);
    expect(identifiers).not.toContain('generation');
    expect(identifiers).not.toContain('startGeneration');
  });

  it.each(['dev:macos', 'dev:ios', 'build:macos', 'build:ios'])(
    '%s ensures the render-core WASM artifact before Vite starts',
    (script) => {
      expect(packageJson.scripts[`pre${script}`]).toBe('pnpm prepare:wasm');
      expect(packageJson.scripts['prepare:wasm']).toContain(
        '@repo/render-core ensure:wasm',
      );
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

  it('routes native macOS dev, E2E, and release through one lifecycle script', () => {
    expect(packageJson.scripts.native).toBe(
      'node --env-file-if-exists=.env.local --import tsx scripts/build/native.ts',
    );
    expect(packageJson.scripts['dev:native']).toBe('pnpm native dev');
    expect(packageJson.scripts['build:native']).toBe('pnpm build:macos');
    expect(packageJson.scripts['build:e2e:native']).toBe('pnpm native e2e');
    expect(packageJson.scripts.build).toBe('pnpm build:frontend');
    expect(packageJson.scripts['build:macos']).toBe('pnpm native release');
    expect(rootPackageJson.scripts['native:build:macos']).toBe(
      'turbo run native#build:macos',
    );
    expect(rootPackageJson.scripts['e2e:build:macos']).toBe(
      'pnpm --filter native build:e2e:native',
    );
  });

  it('routes the root native iOS build through Turbo', () => {
    expect(rootPackageJson.scripts['native:build:ios']).toBe(
      'turbo run native#build:ios',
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

  it.each(['dev:macos', 'dev:ios', 'build:macos', 'build:ios'])(
    'Turbo preserves caller RUSTFLAGS for native %s',
    (task) => {
      expect(turboJson.tasks[task]?.env).toEqual(['RUSTFLAGS']);
    },
  );

  it('makes the generic native build run uncacheable WASM validation', () => {
    expect(turboJson.tasks['native#build']).toMatchObject({
      cache: false,
      dependsOn: ['^build', '//#ensure:links', '@repo/render-core#ensure:wasm'],
      env: ['RUSTFLAGS'],
      inputs: ['$TURBO_DEFAULT$', '.env*'],
      outputs: ['dist/**'],
    });
  });

  it('preserves WASM validation inputs through the generic native dev delegate', () => {
    expect(packageJson.scripts.dev).toBe('pnpm dev:macos');
    expect(turboJson.tasks['native#dev']).toMatchObject({
      cache: false,
      persistent: true,
      dependsOn: ['//#ensure:links', '@repo/render-core#ensure:wasm'],
      env: ['RUSTFLAGS'],
    });
  });

  it('uses the same frontend config for macOS and iOS commands', () => {
    expect(packageJson.scripts['dev:macos']).toBe(
      packageJson.scripts['dev:ios'],
    );
    expect(packageJson.scripts['dev:macos']).toBe('vite');
    expect(packageJson.scripts['build:frontend']).toBe(
      packageJson.scripts['build:ios'],
    );
    expect(packageJson.scripts['build:frontend']).toContain('tsc -b');
    expect(packageJson.scripts['test:macos']).toBe(
      packageJson.scripts['test:ios'],
    );
    expect(packageJson.scripts['check-types:macos']).toBe(
      packageJson.scripts['check-types:ios'],
    );
    expect(packageJson.scripts['check-types:macos']).toBe('tsc -b --noEmit');
  });

  it('uses fingerprint validation instead of an unconditional WASM build for web dev', () => {
    const dependencies = turboJson.tasks['web#dev']?.dependsOn ?? [];
    expect(dependencies).toContain('@repo/render-core#ensure:wasm');
    expect(dependencies).not.toContain('@repo/render-core#build:wasm');
  });
});
it('starts provider tools and provider credential discovery only after device services are admitted', () => {
  expect(nativeLibSource).not.toContain('startup::start(app.handle())');
  const mcp = readFileSync(
    join(process.cwd(), 'src-tauri/src/local_mcp.rs'),
    'utf8',
  );
  expect(mcp).toContain('startup::activate');
  expect(mcp).toContain('startup::deactivate');
});
