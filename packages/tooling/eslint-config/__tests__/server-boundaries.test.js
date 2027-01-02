import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { ESLint } from 'eslint';
import { config } from '../server.js';

// eslint-plugin-boundaries classifies files by resolving real paths, and a descriptor or selector
// it no longer understands makes the rule pass silently. Lint a small hexagonal fixture on disk so
// a plugin upgrade that stops matching, or keeps matching only through deprecated syntax, fails here.

const FIXTURE = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      module: 'esnext',
      moduleResolution: 'bundler',
      strict: true,
    },
  }),
  'src/features/agent/domain/entity.ts': 'export const entity = 1;\n',
  'src/features/agent/domain/ports/port.ts':
    "import { entity } from '../entity';\nexport const port = entity;\n",
  'src/features/agent/application/useCase.ts':
    "import { entity } from '../domain/entity';\nexport const useCase = entity;\n",
  'src/features/agent/adapters/repository.ts':
    "import { useCase } from '../application/useCase';\nimport { server } from '../../../platform/server';\nexport const repository = [useCase, server];\n",
  'src/platform/server.ts':
    "import { helper } from '../shared/helper';\nexport const server = helper;\n",
  'src/shared/helper.ts': 'export const helper = 1;\n',
  'src/main/compose.ts':
    "import { repository } from '../features/agent/adapters/repository';\nexport const app = repository;\n",
  // Forbidden directions, one per layer rule.
  'src/features/agent/domain/leak.ts':
    "import { repository } from '../adapters/repository';\nexport const leak = repository;\n",
  'src/features/agent/domain/ports/typeLeak.ts':
    "import type { useCase } from '../../application/useCase';\nexport type Leak = typeof useCase;\n",
  'src/platform/leak.ts':
    "import { useCase } from '../features/agent/application/useCase';\nexport const leak = useCase;\n",
  'src/shared/leak.ts':
    "import { server } from '../platform/server';\nexport const leak = server;\n",
};

let cwd;
let results;
let warnings;

before(async () => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'server-boundaries-')));
  for (const [path, source] of Object.entries(FIXTURE)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), source);
  }
  // Element patterns resolve against the process working directory, as they do when a
  // package's `lint` script runs ESLint from its own root.
  const originalCwd = process.cwd();
  const originalWarn = console.warn;
  warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  process.chdir(cwd);
  try {
    const eslint = new ESLint({
      cwd,
      overrideConfigFile: true,
      overrideConfig: config,
    });
    results = await eslint.lintFiles(['src/**/*.ts']);
  } finally {
    process.chdir(originalCwd);
    console.warn = originalWarn;
  }
});

after(() => rmSync(cwd, { recursive: true, force: true }));

function boundaryViolations() {
  return results
    .flatMap((result) =>
      result.messages
        .filter((message) => message.ruleId === 'boundaries/dependencies')
        .map(
          (message) =>
            `${result.filePath.slice(cwd.length + 1)}: ${message.message}`,
        ),
    )
    .sort();
}

test('reports every import that crosses a layer the wrong way, including type-only imports', () => {
  assert.deepEqual(boundaryViolations(), [
    'src/features/agent/domain/leak.ts: There is no policy allowing dependencies from elements of type "domain" to elements of type "adapters"',
    'src/features/agent/domain/ports/typeLeak.ts: There is no policy allowing dependencies from elements of type "domain" to elements of type "application"',
    'src/platform/leak.ts: There is no policy allowing dependencies from elements of type "platform" to elements of type "application"',
    'src/shared/leak.ts: There is no policy allowing dependencies from elements of type "shared" to elements of type "platform"',
  ]);
});

test('configures the plugin without deprecated syntax', () => {
  assert.deepEqual(
    warnings.filter((warning) => warning.includes('[boundaries]')),
    [],
  );
});
