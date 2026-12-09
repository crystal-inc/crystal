import { describe, it, expect } from 'vitest';
import { openPluginSession } from '../../src/frontends/session/openPluginSession';
import type { PluginModule } from '../../src/frontends/session/types';
import type { FigmaSessionLike } from '../../src/frontends/facade/figma/figmaFacade';
import { Unimplemented } from '../../src/errors';
import { makeFakeSessionBackend, settle } from './_fakeSessionBackend';

describe('openPluginSession — lifecycle', () => {
  it('does not run main when the supplied signal is already aborted', async () => {
    const { backend, committed } = makeFakeSessionBackend();
    const ac = new AbortController();
    ac.abort();
    let ran = false;

    const session = await openPluginSession(
      backend,
      'figma',
      {
        main() {
          ran = true;
        },
      },
      { signal: ac.signal },
    );

    expect(ran).toBe(false);
    expect(committed).toHaveLength(0);
    session.close();
  });

  it('closes registered events and shown UI when main rejects, then rethrows', async () => {
    const { backend, events } = makeFakeSessionBackend();
    let closes = 0;
    backend.ui = {
      show() {},
      postMessage() {},
      onMessage() {},
      resize() {},
      close() {
        closes++;
      },
    };

    await expect(
      openPluginSession(backend, 'figma', {
        main(api) {
          const figma = api as FigmaSessionLike;
          figma.on('selectionchange', () => {});
          figma.showUI('<p>open</p>');
          throw new Error('main failed');
        },
      }),
    ).rejects.toThrow('main failed');

    expect(events.sel.ended).toBe(events.sel.started);
    expect(closes).toBe(1);
  });

  it('runs main() as the first action, then commits each event handler as its own action', async () => {
    const { backend, committed, events } = makeFakeSessionBackend();

    const plugin: PluginModule = {
      main(api) {
        const figma = api as FigmaSessionLike;
        // main() writes → lands in the 'plugin: run' action.
        figma.createRectangle();
        // register a scene-event handler → each firing is its OWN action.
        figma.on('selectionchange', () => {
          figma.createEllipse();
        });
      },
    };

    const session = await openPluginSession(backend, 'figma', plugin);

    // main() ran + committed exactly once.
    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('plugin: run');
    expect(
      committed[0]!.ops.some(
        (o) => o.kind === 'create' && o.nodeKind === 'rect',
      ),
    ).toBe(true);

    // the events hub subscribed the selection stream lazily on figma.on(...).
    expect(events.sel.started).toBe(1);

    // a selection change fires the handler → a SECOND, separately-labeled commit.
    events.sel.push({
      kind: 'selectionChanged',
      selectedIds: ['a'],
      hoveredId: null,
    });
    await settle(() => committed.length === 2);

    expect(committed).toHaveLength(2);
    expect(committed[1]!.label).toBe('plugin: selectionchange');
    expect(
      committed[1]!.ops.some(
        (o) => o.kind === 'create' && o.nodeKind === 'ellipse',
      ),
    ).toBe(true);

    session.close();
  });

  it('close() disposes the events hub (loops torn down) and stops further handler commits', async () => {
    const { backend, committed, events } = makeFakeSessionBackend();

    const plugin: PluginModule = {
      main(api) {
        (api as FigmaSessionLike).on('selectionchange', () => {
          (api as FigmaSessionLike).createRectangle();
        });
      },
    };

    const session = await openPluginSession(backend, 'figma', plugin);
    expect(events.sel.started).toBe(1);
    expect(events.sel.ended).toBe(0);

    session.close();

    // every started pump loop was torn down (leak-free).
    expect(events.sel.ended).toBe(events.sel.started);

    // a post-close push delivers nothing → no new commit.
    const before = committed.length;
    events.sel.push({
      kind: 'selectionChanged',
      selectedIds: ['x'],
      hoveredId: null,
    });
    await settle(() => committed.length > before, 5);
    expect(committed.length).toBe(before);
  });

  it('close() is idempotent', async () => {
    const { backend } = makeFakeSessionBackend();
    const session = await openPluginSession(backend, 'figma', { main() {} });
    expect(() => {
      session.close();
      session.close();
    }).not.toThrow();
  });

  it('close() releases the host UI exactly once', async () => {
    const { backend } = makeFakeSessionBackend();
    let closes = 0;
    backend.ui = {
      show() {},
      postMessage() {},
      onMessage() {},
      resize() {},
      close() {
        closes++;
      },
    };
    const session = await openPluginSession(backend, 'figma', { main() {} });

    session.close();
    session.close();

    expect(closes).toBe(1);
  });

  it('an external signal abort tears the session down', async () => {
    const { backend, events } = makeFakeSessionBackend();
    const ac = new AbortController();
    await openPluginSession(
      backend,
      'figma',
      {
        main(api) {
          (api as FigmaSessionLike).on('selectionchange', () => {});
        },
      },
      { signal: ac.signal },
    );
    expect(events.sel.started).toBe(1);
    ac.abort();
    expect(events.sel.ended).toBe(1);
  });
});

describe('openPluginSession — never-silent R5 stubs (R3)', () => {
  it('figma.clientStorage.getAsync and figma.showUI throw Unimplemented (not a silent empty / no-op)', async () => {
    const { backend } = makeFakeSessionBackend();

    let figma: FigmaSessionLike | undefined;
    await openPluginSession(backend, 'figma', {
      main(api) {
        figma = api as FigmaSessionLike;
      },
    });

    // access-site throw: reaching .getAsync on the stubbed storage port throws.
    expect(() => figma!.clientStorage.getAsync).toThrow(Unimplemented);
    // call-site throw: showUI routes to the stubbed ui.show.
    expect(() => figma!.showUI('<b>hi</b>')).toThrow(Unimplemented);
    // and the runtime port itself is a never-silent proxy end-to-end.
    expect(() => figma!.notify('hey')).toThrow(Unimplemented);
  });
});
