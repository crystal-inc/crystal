import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { compatibilityBoundaryGuard } from '../compatibility-guard.js';

function violations(filename, code) {
  const messages = new Linter({ cwd: '/project' }).verify(
    code,
    [
      {
        files: ['**/*.{js,jsx,ts,tsx}'],
        languageOptions: {
          parser: tseslint.parser,
          ecmaVersion: 'latest',
          sourceType: 'module',
        },
        ...compatibilityBoundaryGuard(),
      },
    ],
    { filename: `/project/src/${filename}` },
  );
  assert.equal(
    messages.some(
      (message) =>
        message.fatal || message.message.includes('No matching configuration'),
    ),
    false,
  );
  return messages.filter(
    (message) => message.ruleId === 'compatibility/owner-ingress',
  );
}

for (const [file, source] of [
  [
    'features/agent/ui/Panel.tsx',
    "import { decode } from '../compatibility/index';",
  ],
  [
    'features/agent/domain/event.ts',
    "import { decode } from '@/features/agent/compatibility/index';",
  ],
  [
    'features/agent/domain/event.ts',
    "type Historical = import('../compatibility/spawn/v1/schema').Legacy;",
  ],
  [
    'features/editor/core/operations/insertNode.ts',
    "import { decode } from '../../compatibility/index';",
  ],
  [
    'features/agent/application/read.ts',
    "export * from '../compatibility/spawn/v1/schema';",
  ],
  [
    'features/agent/application/read.ts',
    "const handler = import('../compatibility/spawn/v1/execute');",
  ],
  [
    'features/agent/application/read.ts',
    "const old = require('../compatibility/spawn/v1');",
  ],
  [
    'features/agent/application/read.ts',
    "import { old } from '../compatibility/spawn/v1/index';",
  ],
  ['features/agent/compatibility/spawn/index.ts', "import React from 'react';"],
  [
    'features/agent/compatibility/spawn/index.ts',
    "import { Button } from '@repo/ui-kit';",
  ],
  [
    'features/agent/compatibility/spawn/index.ts',
    "import { Button } from '@repo/ui-kit/button';",
  ],
  [
    'features/agent/compatibility/spawn/index.ts',
    "import { useMountEffect } from '@repo/shared/react';",
  ],
  [
    'features/agent/compatibility/spawn/v1/execute.ts',
    "import { Panel } from '../../../ui/Panel';",
  ],
]) {
  test(`refuses historical coupling: ${file}: ${source}`, () => {
    assert.equal(violations(file, source).length, 1);
  });
}

for (const [file, source] of [
  [
    'features/agent/application/read.ts',
    "import { decode } from '../compatibility/spawn/index';",
  ],
  [
    'features/agent/application/read.ts',
    "import { decode } from '@/features/agent/compatibility/index';",
  ],
  [
    'features/agent/compatibility/spawn/index.ts',
    "import { execute } from './v1/execute';",
  ],
  [
    'features/agent/compatibility/spawn/v1/execute.ts',
    "import { validate } from './schema';",
  ],
  [
    'features/agent/application/read.ts',
    "import { planVersionMigration } from '@repo/shared/compatibility';",
  ],
  [
    '__tests__/agent.test.ts',
    "import { old } from '@/features/agent/compatibility/spawn/v1/schema';",
  ],
  [
    'features/agent/ui/Panel.tsx',
    "import { current } from '../application/read';",
  ],
]) {
  test(`allows current ingress or historical test: ${file}: ${source}`, () => {
    assert.equal(violations(file, source).length, 0);
  });
}
