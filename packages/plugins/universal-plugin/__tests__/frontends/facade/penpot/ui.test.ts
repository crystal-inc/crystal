import { describe, it, expect } from 'vitest';
import { penpotSessionFacade } from '../../../../src/frontends/facade/penpot/penpotFacade';
import { Unimplemented } from '../../../../src/errors';
import { makeFakeUi, makeUiRuntime, stubActionRunner } from '../_fakeUi';

/**
 * R4 layer D — the penpot `ui.*` façade. Penpot's iframe UI reads `event.data`
 * directly and posts a raw payload, so the façade is PASS-THROUGH in both
 * directions — NO `{ pluginMessage }` wrapper (the figma-vs-penpot envelope
 * difference this unit hinges on).
 */
function setup() {
  const fake = makeFakeUi();
  const penpot = penpotSessionFacade(makeUiRuntime(fake.ui, 'penpot'), stubActionRunner());
  return { fake, penpot };
}

describe('penpot.ui.open — url mount', () => {
  it('maps to runtime.ui.show(url, { kind: "url", title: name, ...opts })', () => {
    const { fake, penpot } = setup();
    penpot.ui.open('My plugin', 'https://plugin.example/ui', { width: 300, height: 400 });
    expect(fake.shown).toHaveLength(1);
    expect(fake.shown[0]!.source).toBe('https://plugin.example/ui');
    expect(fake.shown[0]!.opts).toEqual({ kind: 'url', title: 'My plugin', width: 300, height: 400 });
  });
});

describe('penpot.ui — pass-through messaging (no wrapper)', () => {
  it('sendMessage passes the payload THROUGH verbatim — no { pluginMessage }', () => {
    const { fake, penpot } = setup();
    penpot.ui.sendMessage({ type: 'x', n: 1 });
    expect(fake.posted).toEqual([{ type: 'x', n: 1 }]);
  });

  it('onMessage receives the payload THROUGH — no unwrapping', () => {
    const { fake, penpot } = setup();
    const seen: unknown[] = [];
    penpot.ui.onMessage((msg) => seen.push(msg));
    fake.deliver({ type: 'y' });
    expect(seen).toEqual([{ type: 'y' }]);
  });

  it('a { pluginMessage } payload is delivered VERBATIM (penpot never unwraps)', () => {
    const { fake, penpot } = setup();
    const seen: unknown[] = [];
    penpot.ui.onMessage((msg) => seen.push(msg));
    fake.deliver({ pluginMessage: { inner: true } });
    expect(seen).toEqual([{ pluginMessage: { inner: true } }]);
  });

  it('round-trips send then receive with the identical raw payload', () => {
    const { fake, penpot } = setup();
    const seen: unknown[] = [];
    penpot.ui.onMessage((msg) => seen.push(msg));
    penpot.ui.sendMessage({ hello: 'ui' });
    expect(fake.posted).toEqual([{ hello: 'ui' }]);
    fake.deliver({ hello: 'main' });
    expect(seen).toEqual([{ hello: 'main' }]);
  });
});

describe('penpot.ui.resize', () => {
  it('forwards to runtime.ui.resize', () => {
    const { fake, penpot } = setup();
    penpot.ui.resize(320, 480);
    expect(fake.resized).toEqual({ width: 320, height: 480 });
  });
});

describe('penpot.ui — never-silent', () => {
  it('an unmapped penpot.ui.<x> throws Unimplemented (penpot has no ui.close — closePlugin closes)', () => {
    const { penpot } = setup();
    expect(() => {
      // @ts-expect-error — close is not part of penpot.ui
      penpot.ui.close();
    }).toThrow(Unimplemented);
  });
});
