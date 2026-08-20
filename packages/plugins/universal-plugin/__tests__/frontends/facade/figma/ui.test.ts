import { describe, it, expect } from 'vitest';
import { figmaSessionFacade } from '../../../../src/frontends/facade/figma/figmaFacade';
import { Unimplemented } from '../../../../src/errors';
import { makeFakeUi, makeUiRuntime, stubActionRunner } from '../_fakeUi';

/**
 * R4 layer D — the figma `ui.*` façade. The load-bearing correctness is the
 * `{ pluginMessage }` ENVELOPE: figma wraps main→UI outbound and unwraps UI→main
 * inbound, so an UNMODIFIED figma plugin + its iframe UI (which posts
 * `{ pluginMessage }`) round-trips over crystal's neutral, unwrapped bridge.
 */
function setup() {
  const fake = makeFakeUi();
  const figma = figmaSessionFacade(makeUiRuntime(fake.ui, 'figma'), stubActionRunner());
  return { fake, figma };
}

describe('figma.showUI — inline html mount', () => {
  it('maps to runtime.ui.show(html, { kind: "html", ...opts })', () => {
    const { fake, figma } = setup();
    figma.showUI('<html>hi</html>', { width: 320, height: 200, title: 'X' });
    expect(fake.shown).toHaveLength(1);
    expect(fake.shown[0]!.source).toBe('<html>hi</html>');
    expect(fake.shown[0]!.opts).toEqual({ kind: 'html', width: 320, height: 200, title: 'X' });
  });

  it('defaults to kind:"html" with no opts', () => {
    const { fake, figma } = setup();
    figma.showUI('<b>hi</b>');
    expect(fake.shown[0]!.opts).toEqual({ kind: 'html' });
  });
});

describe('figma.ui — { pluginMessage } envelope', () => {
  it('postMessage WRAPS the payload in { pluginMessage } (main→UI outbound)', () => {
    const { fake, figma } = setup();
    figma.ui.postMessage({ type: 'x', n: 1 });
    // exactly what crosses the neutral seam → what the iframe reads as event.data.pluginMessage
    expect(fake.posted).toEqual([{ pluginMessage: { type: 'x', n: 1 } }]);
  });

  it('onmessage UNWRAPS an inbound { pluginMessage } (UI→main inbound)', () => {
    const { fake, figma } = setup();
    const seen: unknown[] = [];
    figma.ui.onmessage = (msg) => {
      seen.push(msg);
    };
    // the raw payload the neutral bridge delivers is the iframe's { pluginMessage } post
    fake.deliver({ pluginMessage: { type: 'y' } });
    expect(seen).toEqual([{ type: 'y' }]);
  });

  it('round-trips: main posts wrapped, the UI reply is unwrapped back to onmessage', () => {
    const { fake, figma } = setup();
    const seen: unknown[] = [];
    figma.ui.onmessage = (msg) => {
      seen.push(msg);
    };
    figma.ui.postMessage({ ping: true });
    expect(fake.posted).toEqual([{ pluginMessage: { ping: true } }]);
    fake.deliver({ pluginMessage: { pong: true } });
    expect(seen).toEqual([{ pong: true }]);
  });

  it('delivers an { origin } props object as onmessage\'s second arg', () => {
    const { fake, figma } = setup();
    let props: unknown;
    figma.ui.onmessage = (_msg, p) => {
      props = p;
    };
    fake.deliver({ pluginMessage: {} });
    expect(props).toMatchObject({ origin: expect.any(String) });
  });

  it('defensively passes an already-unwrapped inbound payload straight through', () => {
    const { fake, figma } = setup();
    const seen: unknown[] = [];
    figma.ui.onmessage = (msg) => {
      seen.push(msg);
    };
    fake.deliver({ type: 'raw' }); // no pluginMessage wrapper
    expect(seen).toEqual([{ type: 'raw' }]);
  });
});

describe('figma.ui.on / once / off — message listeners', () => {
  it('on("message", cb) also unwraps; off removes it', () => {
    const { fake, figma } = setup();
    const seen: unknown[] = [];
    const cb = (msg: unknown): void => {
      seen.push(msg);
    };
    figma.ui.on('message', cb);
    fake.deliver({ pluginMessage: 1 });
    figma.ui.off('message', cb);
    fake.deliver({ pluginMessage: 2 });
    expect(seen).toEqual([1]);
  });

  it('once("message", cb) fires exactly once then self-removes', () => {
    const { fake, figma } = setup();
    const seen: unknown[] = [];
    figma.ui.once('message', (msg) => {
      seen.push(msg);
    });
    fake.deliver({ pluginMessage: 'a' });
    fake.deliver({ pluginMessage: 'b' });
    expect(seen).toEqual(['a']);
  });

  it('registers a SINGLE runtime.ui.onMessage dispatcher regardless of listener count', () => {
    const { fake, figma } = setup();
    figma.ui.onmessage = () => {};
    figma.ui.on('message', () => {});
    figma.ui.on('message', () => {});
    expect(fake.subscriptions).toBe(1);
  });

  it('an unsupported figma.ui.on type throws Unimplemented', () => {
    const { figma } = setup();
    expect(() => {
      // @ts-expect-error — figma.ui.on only accepts 'message'
      figma.ui.on('drop', () => {});
    }).toThrow(Unimplemented);
  });
});

describe('figma.ui.resize / close', () => {
  it('forward to runtime.ui', () => {
    const { fake, figma } = setup();
    figma.ui.resize(400, 300);
    expect(fake.resized).toEqual({ width: 400, height: 300 });
    figma.ui.close();
    expect(fake.closed).toBe(1);
  });
});

describe('figma.ui — never-silent', () => {
  it('an unmapped figma.ui.<x> throws Unimplemented (not a silent undefined)', () => {
    const { figma } = setup();
    expect(() => {
      // @ts-expect-error — reposition is not part of the mapped figma.ui surface
      figma.ui.reposition(0, 0);
    }).toThrow(Unimplemented);
  });
});
