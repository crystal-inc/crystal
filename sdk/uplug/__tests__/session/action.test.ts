import { describe, it, expect } from 'vitest';
import { runAction, createSessionActionRunner, NoActiveActionError } from '../../src/frontends/session/action';
import { figmaFacade, type FigmaLike } from '../../src/frontends/facade/figma/figmaFacade';
import { makeFakeSessionBackend } from './_fakeSessionBackend';

describe('runAction — the per-action commit boundary', () => {
  it('lands a two-write async handler as EXACTLY ONE commit', async () => {
    const { backend, committed } = makeFakeSessionBackend();

    await runAction(backend, 'plugin: action', figmaFacade, async (figma) => {
      figma.createRectangle();
      await Promise.resolve(); // a session handler MAY await (the sync-only bound is dropped)
      figma.createEllipse();
    });

    expect(committed).toHaveLength(1);
    expect(committed[0]!.label).toBe('plugin: action');
    const creates = committed[0]!.ops.filter((o) => o.kind === 'create');
    expect(creates.map((o) => (o.kind === 'create' ? o.nodeKind : null))).toEqual(['rect', 'ellipse']);
  });

  it('a SECOND action produces a SECOND, separate commit', async () => {
    const { backend, committed } = makeFakeSessionBackend();

    await runAction(backend, 'plugin: a', figmaFacade, (figma) => {
      figma.createRectangle();
    });
    await runAction(backend, 'plugin: b', figmaFacade, (figma) => {
      figma.createEllipse();
    });

    expect(committed).toHaveLength(2);
    expect(committed.map((c) => c.label)).toEqual(['plugin: a', 'plugin: b']);
  });

  it('a THROWING handler revokes WITHOUT committing (no partial write)', async () => {
    const { backend, committed } = makeFakeSessionBackend();

    await expect(
      runAction(backend, 'plugin: boom', figmaFacade, (figma) => {
        figma.createRectangle();
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(committed).toHaveLength(0);
  });

  it('returns the handler result', async () => {
    const { backend } = makeFakeSessionBackend();
    const ref = await runAction(backend, 'p', figmaFacade, (figma) => figma.createRectangle().id);
    expect(String(ref)).toBe('t1');
  });
});

describe('createSessionActionRunner — delegation + boundaries', () => {
  it('scene ops delegate to the CURRENT action; each run() is its own commit', async () => {
    const { backend, committed } = makeFakeSessionBackend();
    const runner = createSessionActionRunner<FigmaLike>(backend, figmaFacade);

    // A "session facade" scene op: read the current action's inner façade.
    await runner.run('plugin: run', () => {
      runner.current().createRectangle();
    });
    await runner.run('plugin: event', () => {
      runner.current().createEllipse();
    });

    expect(committed.map((c) => c.label)).toEqual(['plugin: run', 'plugin: event']);
    expect(committed[0]!.ops.some((o) => o.kind === 'create' && o.nodeKind === 'rect')).toBe(true);
    expect(committed[1]!.ops.some((o) => o.kind === 'create' && o.nodeKind === 'ellipse')).toBe(true);
  });

  it('current() throws NoActiveActionError outside any action boundary', () => {
    const { backend } = makeFakeSessionBackend();
    const runner = createSessionActionRunner<FigmaLike>(backend, figmaFacade);
    expect(() => runner.current()).toThrow(NoActiveActionError);
  });

  it('commitBoundary() splits one handler into TWO undo entries (figma.commitUndo)', async () => {
    const { backend, committed } = makeFakeSessionBackend();
    const runner = createSessionActionRunner<FigmaLike>(backend, figmaFacade);

    await runner.run('plugin: run', () => {
      runner.current().createRectangle();
      runner.commitBoundary(); // commit segment 1, continue in a fresh recorder
      runner.current().createEllipse();
    });

    expect(committed).toHaveLength(2);
    expect(committed[0]!.ops.some((o) => o.kind === 'create' && o.nodeKind === 'rect')).toBe(true);
    expect(committed[1]!.ops.some((o) => o.kind === 'create' && o.nodeKind === 'ellipse')).toBe(true);
  });
});
