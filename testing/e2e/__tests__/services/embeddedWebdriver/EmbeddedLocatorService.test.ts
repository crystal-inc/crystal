import assert from 'node:assert/strict';
import test from 'node:test';

import { EmbeddedLocatorService } from '../../../services/embeddedWebdriver/EmbeddedLocatorService.ts';

const commandNames = [
  'findElements',
  'findElementsFromElement',
  'findElementsFromShadowRoot',
] as const;

type Lookup = (...args: string[]) => Promise<unknown>;

function createDriver() {
  // Model the provider's shared scratch slots and separate registration eval.
  // Yielding between them makes the observed wrong-element race deterministic.
  let scratch = '';
  const lookup: Lookup = async (...args) => {
    const selector = args.at(-1);
    assert.ok(selector);
    if (selector === 'invalid-selector') throw new Error('invalid selector');
    scratch = selector;
    await Promise.resolve();
    return [{ ELEMENT: scratch }];
  };
  const commands = new Map<string, Lookup>(
    commandNames.map((name) => [name, lookup]),
  );
  const wrapped: string[] = [];
  const browser: Pick<WebdriverIO.Browser, 'overwriteCommand'> = {
    overwriteCommand(name: string, replacement: (...args: never[]) => unknown) {
      wrapped.push(name);
      commands.set(
        name,
        async (...args) =>
          await Reflect.apply(replacement, browser, [lookup, ...args]),
      );
    },
  };
  const invoke = async (name: string, selector: string) => {
    const command = commands.get(name);
    assert.ok(command);
    return await command('css selector', selector);
  };
  return { browser, invoke, wrapped };
}

test('concurrent provider lookups reproduce wrong-element registration without the boundary', async () => {
  const driver = createDriver();
  assert.deepEqual(
    await Promise.all([
      driver.invoke('findElements', 'canvas'),
      driver.invoke('findElementsFromElement', 'bottom-right-handle'),
    ]),
    [
      [{ ELEMENT: 'bottom-right-handle' }],
      [{ ELEMENT: 'bottom-right-handle' }],
    ],
  );
});

test('one boundary preserves element identities across concurrent root, child and shadow lookups', async () => {
  const driver = createDriver();
  new EmbeddedLocatorService().before({}, [], driver.browser);
  const selectors = ['canvas', 'bottom-right-handle', 'shadow-button'];
  const lookups = commandNames.map((name, index) => {
    const selector = selectors[index];
    assert.ok(selector);
    return driver.invoke(name, selector);
  });
  assert.deepEqual(
    await Promise.all(lookups),
    selectors.map((selector) => [{ ELEMENT: selector }]),
  );
  // Single-element commands use unique references, and unrelated protocol
  // commands retain their concurrency. Only these three need serialization.
  assert.deepEqual(driver.wrapped, commandNames);
});

test('a rejected lookup releases the boundary without hiding its failure', async () => {
  const driver = createDriver();
  new EmbeddedLocatorService().before({}, [], driver.browser);
  const rejected = driver.invoke('findElements', 'invalid-selector');
  const next = driver.invoke('findElementsFromShadowRoot', 'valid-button');
  await assert.rejects(rejected, /invalid selector/);
  assert.deepEqual(await next, [{ ELEMENT: 'valid-button' }]);
});

test('sessions own independent boundaries', async () => {
  const service = new EmbeddedLocatorService();
  const first = createDriver();
  const second = createDriver();
  service.before({}, [], first.browser);
  service.before({}, [], second.browser);
  assert.deepEqual(
    await Promise.all([
      first.invoke('findElements', 'first-document'),
      second.invoke('findElements', 'second-document'),
    ]),
    [[{ ELEMENT: 'first-document' }], [{ ELEMENT: 'second-document' }]],
  );
});
