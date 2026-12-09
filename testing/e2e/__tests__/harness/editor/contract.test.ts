import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import type { Rect } from '../../../harness/core/input/input.ts';
import type { E2ETarget } from '../../../harness/core/runtime/target.ts';
import type { ExecutionContext } from '../../../config/executionProfile.ts';
import type { AutomationProfile } from '../../../harness/core/runtime/automationProfile.ts';
import type { Harness } from '../../../harness/index.ts';
import { parseVisiblePositionValue } from '../../../harness/editor/editor.ts';

const harnessRoot = fileURLToPath(
  new URL('../../../harness/', import.meta.url),
);
const configRoot = fileURLToPath(new URL('../../../config/', import.meta.url));
const creationRoot = fileURLToPath(
  new URL('../../../specs/editor/creation/', import.meta.url),
);
const ordinaryCreationSources = [
  '_runLinearCreationScenario.ts',
  '_runShapeCreationScenario.ts',
  'create-arrow.e2e.ts',
  'create-ellipse.e2e.ts',
  'create-frame.e2e.ts',
  'create-line.e2e.ts',
  'create-polygon.e2e.ts',
  'create-rectangle.e2e.ts',
  'create-section.e2e.ts',
  'create-slice.e2e.ts',
  'create-star.e2e.ts',
  'text/_textPropertiesTestKit.ts',
  'text/font-family-paint.e2e.ts',
  'text/text-creation.e2e.ts',
  'text/text-live-editing.e2e.ts',
  'text/text-properties.bindings.e2e.ts',
  'text/text-properties.capture.e2e.ts',
  'text/text-properties.contexts.e2e.ts',
  'text/text-properties.lifecycle.e2e.ts',
  'text/text-properties.selection.e2e.ts',
  'text/text-properties.session-fresh.e2e.ts',
  'text/text-properties.session-parallel.e2e.ts',
  'text/text-properties.session-reload.e2e.ts',
  'text/text-properties.session-storage.e2e.ts',
  'text/text-properties.transfer.e2e.ts',
  'text/text-properties.values.e2e.ts',
] as const;

type AssertTrue<Value extends true> = Value;
type Exact<Actual, Expected> =
  (<Value>() => Value extends Actual ? 1 : 2) extends <
    Value,
  >() => Value extends Expected ? 1 : 2
    ? true
    : false;

type AuthorSurface = AssertTrue<
  Exact<
    keyof Harness,
    | 'app'
    | 'autocomplete'
    | 'automationProfile'
    | 'clipboard'
    | 'editor'
    | 'execution'
    | 'input'
    | 'target'
  >
>;
type TargetSurface = AssertTrue<Exact<Harness['target'], Readonly<E2ETarget>>>;
type AutomationProfileSurface = AssertTrue<
  Exact<Harness['automationProfile'], Readonly<AutomationProfile>>
>;
type ExecutionSurface = AssertTrue<
  Exact<Harness['execution'], ExecutionContext>
>;
type BoundsSurface = AssertTrue<
  Exact<
    Awaited<ReturnType<Harness['editor']['node']>>['bounds'],
    () => Promise<Rect>
  >
>;

const AUTHOR_SURFACE_PROOF: readonly [
  AuthorSurface,
  TargetSurface,
  AutomationProfileSurface,
  ExecutionSurface,
  BoundsSurface,
] = [true, true, true, true, true];

test('core source cannot depend on editor harness code', async () => {
  const coreRoot = `${harnessRoot}core`;
  const names = (await readdir(coreRoot)).filter((name) =>
    name.endsWith('.ts'),
  );
  const sources = await Promise.all(
    names.map(
      async (name) =>
        [name, await readFile(`${coreRoot}/${name}`, 'utf8')] as const,
    ),
  );

  for (const [name, source] of sources) {
    assert.doesNotMatch(source, /(?:\/harness\/editor\/|\.\.\/editor)/, name);
  }
});

test('general platform configuration cannot depend on editor harness code', async () => {
  const names = (await readdir(configRoot)).filter((name) =>
    name.endsWith('.ts'),
  );
  const sources = await Promise.all(
    names.map(
      async (name) =>
        [name, await readFile(`${configRoot}${name}`, 'utf8')] as const,
    ),
  );

  for (const [name, source] of sources) {
    assert.doesNotMatch(
      source,
      /(?:\/harness\/editor\/|\.\.\/harness\/editor)/,
      name,
    );
  }
});

test('shared creation author sources contain no transport, raw selector, or product node id', async () => {
  assert.deepEqual(AUTHOR_SURFACE_PROOF, [true, true, true, true, true]);
  for (const name of ordinaryCreationSources) {
    const source = await readFile(`${creationRoot}${name}`, 'utf8');

    assert.doesNotMatch(source, /\bbrowser\s*\./, name);
    assert.doesNotMatch(source, /\bcapabilit(?:y|ies)\b/i, name);
    // `.\/\/` is here because the web accessible-name query is now an XPath
    // union the harness builds itself: hand-writing one beside a spec would be
    // the same mistake `aria/` used to be.
    assert.doesNotMatch(
      source,
      /(?:aria\/|\.\/\/|-ios predicate|data-node-id|nodeId|\$\$?\s*\()/,
      name,
    );
  }
});

test('visible position values accept only non-empty finite numbers', () => {
  assert.equal(parseVisiblePositionValue('X', '200'), 200);
  assert.equal(parseVisiblePositionValue('Y', '-12.5'), -12.5);
  assert.throws(() => parseVisiblePositionValue('X', ''), /X.*empty/i);
  assert.throws(() => parseVisiblePositionValue('X', 'Infinity'), /X.*finite/i);
  assert.throws(() => parseVisiblePositionValue('Y', 'mixed'), /Y.*finite/i);
});
