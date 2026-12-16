import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { privateServerBoundaryGuard } from '../private-server-guard.js';

function violations(filename, code) {
  const messages = new Linter({ cwd: '/project' }).verify(code, [{
    files: ['**/*.{js,jsx,ts,tsx}'],
    languageOptions: { parser: tseslint.parser, ecmaVersion: 'latest', sourceType: 'module' },
    ...privateServerBoundaryGuard(),
  }], { filename: `/project/${filename}` });
  assert.equal(messages.some(message => message.fatal || message.message.includes('No matching configuration')), false);
  return messages.filter(message => message.ruleId === 'private-server/no-import');
}

for (const [file, source] of [
  ['packages/client/product/__tests__/a/b.test.ts', "import { x } from '../../../../../apps/server/src/local-agent/editor/editor-requests';"],
  ['packages/client/product/__tests__/a/b.test.ts', "const m = await import('../../../../../apps/server/src/thumbnail-grid');"],
  ['packages/web-capture/__tests__/a.test.ts', "import { host } from '../../../apps/server/src/features/capture/host';"],
  ['packages/web-capture/src/a.ts', "export * from '../../../.private/crystal-server/apps/server/src/x';"],
  ['apps/native/src/a.ts', "type T = import('../../server/src/x').T;"],
  ['apps/native/src/a.ts', "const s = require('server/src/x');"],
  ['apps/web/src/a.ts', "import { x } from 'server';"],
]) {
  test(`refuses a private server import: ${file}: ${source}`, () => {
    assert.equal(violations(file, source).length, 1);
  });
}

for (const [file, source] of [
  ['packages/client/product/src/a.ts', "import { LocalAgentEditorErrorSchema } from '@repo/api-contracts/local-ai/helper';"],
  ['packages/client/product/src/a.ts', "import { x } from '../server/x';"],
  ['packages/client/product/src/a.ts', "import { x } from '@/features/server/x';"],
  ['apps/native/src/a.ts', "import { x } from './host/server';"],
  ['apps/server/__tests__/a.test.ts', "import { x } from '../src/local-agent/editor/editor-requests';"],
  ['.private/crystal-server/apps/server/src/a.ts', "import { x } from './b';"],
]) {
  test(`allows a public or in-server import: ${file}: ${source}`, () => {
    assert.equal(violations(file, source).length, 0);
  });
}
