// @vitest-environment node
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('keeps shared interaction counters consumable without browser or bundler ambient types', () => {
  const source = fileURLToPath(
    new URL('../../src/interactions/interactionCost.ts', import.meta.url),
  );
  const program = ts.createProgram({
    rootNames: [source],
    options: {
      noEmit: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      types: [],
      lib: ['lib.es2022.d.ts'],
    },
  });
  const diagnostics = ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) =>
      ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
    );
  expect(diagnostics).toEqual([]);
});
