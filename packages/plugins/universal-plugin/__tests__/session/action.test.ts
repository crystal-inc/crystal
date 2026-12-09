import { describe, it, expect } from 'vitest';
import {
  runAction,
  createSessionActionRunner,
  NoActiveActionError,
} from '../../src/frontends/session/action';
import {
  figmaFacade,
  type FigmaLike,
} from '../../src/frontends/facade/figma/figmaFacade';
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
    expect(
      creates.map((o) => (o.kind === 'create' ? o.nodeKind : null)),
    ).toEqual(['rect', 'ellipse']);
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
    const ref = await runAction(
      backend,
      'p',
      figmaFacade,
      (figma) => figma.createRectangle().id,
    );
    expect(String(ref)).toBe('t1');
  });
});

describe('createSessionActionRunner — delegation + boundaries', () => {
  it('aborting cancels the running action and every queued action without a later commit', async () => {
    const { backend, committed } = makeFakeSessionBackend();
    const ac = new AbortController();
    const runner = createSessionActionRunner<FigmaLike>(
      backend,
      figmaFacade,
      undefined,
      undefined,
      ac.signal,
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let queuedRan = false;

    const running = runner.run('plugin: running', async () => {
      runner.current().createRectangle();
      await gate;
    });
    await Promise.resolve();
    const queued = runner.run('plugin: queued', () => {
      queuedRan = true;
      runner.current().createEllipse();
    });

    ac.abort();
    release();

    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    expect(queuedRan).toBe(false);
    expect(committed).toHaveLength(0);
  });

  it('aborting an in-flight signal-aware commit rejects before it can publish a committed result', async () => {
    const { backend, committed } = makeFakeSessionBackend();
    const ac = new AbortController();
    let commitStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      commitStarted = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.assign(backend, {
      commitAction: async (
        label: string,
        ops: Parameters<typeof backend.commit>[1],
        signal: AbortSignal,
      ) => {
        commitStarted();
        await gate;
        signal.throwIfAborted();
        committed.push({ label, ops });
        return [];
      },
    });
    const runner = createSessionActionRunner<FigmaLike>(
      backend,
      figmaFacade,
      undefined,
      undefined,
      ac.signal,
    );

    const action = runner.run('plugin: committing', () => {
      runner.current().createRectangle();
    });
    await started;
    ac.abort();
    release();

    await expect(action).rejects.toMatchObject({ name: 'AbortError' });
    expect(committed).toHaveLength(0);
  });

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

    expect(committed.map((c) => c.label)).toEqual([
      'plugin: run',
      'plugin: event',
    ]);
    expect(
      committed[0]!.ops.some(
        (o) => o.kind === 'create' && o.nodeKind === 'rect',
      ),
    ).toBe(true);
    expect(
      committed[1]!.ops.some(
        (o) => o.kind === 'create' && o.nodeKind === 'ellipse',
      ),
    ).toBe(true);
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
    expect(
      committed[0]!.ops.some(
        (o) => o.kind === 'create' && o.nodeKind === 'rect',
      ),
    ).toBe(true);
    expect(
      committed[1]!.ops.some(
        (o) => o.kind === 'create' && o.nodeKind === 'ellipse',
      ),
    ).toBe(true);
  });

  it('commitBoundary() preserves existing node handles and staged read state', async () => {
    const { backend, committed } = makeFakeSessionBackend();
    const runner = createSessionActionRunner<FigmaLike>(backend, figmaFacade);

    await runner.run('plugin: run', () => {
      const rect = runner.current().createRectangle();
      rect.x = 10;
      runner.commitBoundary();
      expect(rect.x).toBe(10);
      rect.x += 5;
    });

    expect(committed).toHaveLength(2);
    expect(committed[1]!.ops).toContainEqual({
      kind: 'set-scalar',
      ref: expect.any(String),
      prop: 'x',
      value: 15,
    });
  });

  it('serializes overlapping async actions so each owns the active recorder', async () => {
    const { backend, committed } = makeFakeSessionBackend();
    const runner = createSessionActionRunner<FigmaLike>(backend, figmaFacade);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let secondStarted = false;

    const first = runner.run('plugin: first', async () => {
      runner.current().createRectangle();
      await gate;
      runner.current().createEllipse();
    });
    await Promise.resolve();
    const second = runner.run('plugin: second', () => {
      secondStarted = true;
      runner.current().createText();
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(secondStarted).toBe(false);
    release();
    await Promise.all([first, second]);
    expect(committed.map((c) => c.label)).toEqual([
      'plugin: first',
      'plugin: second',
    ]);
    expect(
      committed[0]!.ops
        .filter((o) => o.kind === 'create')
        .map((o) => o.nodeKind),
    ).toEqual(['rect', 'ellipse']);
  });

  it('dispatch reports detached handler rejections instead of leaking an unhandled promise', async () => {
    const { backend } = makeFakeSessionBackend();
    const errors: unknown[] = [];
    const runner = createSessionActionRunner<FigmaLike>(
      backend,
      figmaFacade,
      undefined,
      (error) => errors.push(error),
    );

    runner.dispatch('plugin: event', () => {
      throw new Error('event failed');
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(errors).toHaveLength(1);
    expect(errors[0]).toEqual(
      expect.objectContaining({ message: 'event failed' }),
    );
  });
});
