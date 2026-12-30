import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';
import { inertTextMeasurement } from './_inertTextMeasurement';

const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

/** A shell that answers only when the test says so. */
function openHost() {
  const answers = new Map<string, Array<(value: unknown) => void>>();
  const invoke = vi.fn<TauriInvoke>(
    (command) =>
      new Promise((resolve) => {
        answers.set(command, [...(answers.get(command) ?? []), resolve]);
      }),
  );
  const host = createTauriRenderCoreHost({
    invoke,
    textMeasurement: inertTextMeasurement(),
  });
  return {
    host,
    invoke,
    commands: () => invoke.mock.calls.map(([command]) => command),
    orders: () =>
      invoke.mock.calls.map(
        ([, , headers]) => headers?.['x-crystal-request-order'],
      ),
    async answer(command: string, value: unknown = 0) {
      answers.get(command)!.shift()!(value);
      await settle();
    },
  };
}

const font = { weight: 400, italic: false };
const rect = (width: number) => ({
  x: 0,
  y: 0,
  width,
  height: 100,
  dpr: 2,
  viewportWidth: width,
  viewportHeight: 100,
});

describe('requests the shell runs in the order of their numbers', () => {
  beforeEach(() => {
    vi.stubGlobal('__CRYSTAL_RESOURCE_BATCHES__', true);
    vi.stubGlobal('__CRYSTAL_REQUEST_ORDER__', true);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sends everything the first picture needs before any answer', async () => {
    const { host, commands, orders } = openHost();
    void host.resourceBudget!.read().catch(() => {});
    void host.resizeSurface!(200, 200);
    host.registerFont(1, 1, new Uint8Array([1]), font);
    host.registerFont(1, 2, new Uint8Array([2]), font);
    host.setCanvasRect!(rect(100));
    host.setCanvasActive!(true);
    void host.applyDeltas(new Uint8Array([5]).buffer);
    host.render(0, 16);
    void host.awaitPresentedScene!(new AbortController().signal, 'covered');
    host.registerAsset(3, new Uint8Array([3]));
    await settle();
    expect(commands()).toEqual([
      'claim_canvas_resource_budget',
      'resize_surface',
      'register_resources',
      'set_canvas_output_rect',
      'set_canvas_active',
      'frame_commit',
      'read_presentation_state',
      'register_asset',
    ]);
    const [first] = orders()[0]!.split(':');
    expect(orders()).toEqual(commands().map((_, index) => `${first}:${index}`));
  });

  it('keeps one frame, size and place on the way, so the newest replaces what waits', async () => {
    const { host, invoke, commands, answer } = openHost();
    void host.resizeSurface!(200, 200);
    void host.resizeSurface!(210, 200);
    void host.resizeSurface!(220, 200);
    await settle();
    expect(commands()).toEqual(['resize_surface']);
    await answer('resize_surface');
    expect(invoke.mock.calls.map(([, args]) => args)).toEqual([
      { width: 200, height: 200 },
      { width: 220, height: 200 },
    ]);
    host.setViewport(0, 0, 1, 100, 100, 2);
    host.render(0, 16);
    host.setViewport(1, 0, 1, 100, 100, 2);
    host.render(16, 16);
    host.setViewport(2, 0, 1, 100, 100, 2);
    host.render(32, 16);
    await settle();
    expect(commands().filter((command) => command === 'frame_commit')).toEqual([
      'frame_commit',
    ]);
    await answer('frame_commit');
    expect(
      commands().filter((command) => command === 'frame_commit'),
    ).toHaveLength(2);
  });

  it('lets a request without a number travel alone', async () => {
    const { host, commands, orders, answer } = openHost();
    void host.resizeSurface!(200, 200);
    host.setDebugTiles!(true);
    host.registerAsset(1, new Uint8Array([1]));
    await settle();
    expect(commands()).toEqual(['resize_surface']);
    await answer('resize_surface');
    expect(commands()).toEqual(['resize_surface', 'set_debug_tiles']);
    expect(orders()[1]).toBeUndefined();
    await answer('set_debug_tiles');
    expect(commands().at(-1)).toBe('register_asset');
    expect(orders()[2]).toMatch(/:1$/);
  });

  it('gives the canvas back with the ticket of its activation', async () => {
    const { host, invoke, commands, answer } = openHost();
    host.setCanvasActive!(true);
    host.setCanvasActive!(false);
    await settle();
    expect(commands()).toEqual(['set_canvas_active']);
    await answer('set_canvas_active', 'ticket:1');
    expect(invoke.mock.calls[1]).toEqual([
      'set_canvas_active',
      { active: false, owner: 'ticket:1' },
    ]);
  });

  it('never has a file full of images on the way at once', async () => {
    const { host, invoke } = openHost();
    const image = new Uint8Array(6 * 1024 * 1024);
    for (let id = 0; id < 8; id++) {
      host.registerAsset(id, image);
      await settle();
    }
    const onTheWay = invoke.mock.calls.reduce(
      (bytes, [, body]) => bytes + (body as Uint8Array).byteLength,
      0,
    );
    expect(onTheWay).toBeLessThan(17 * 1024 * 1024);
  });

  it('reports a request the shell refused once, and sends nothing after it', async () => {
    const onHostDead = vi.fn();
    const invoke = vi.fn<TauriInvoke>((command) =>
      command === 'register_asset'
        ? Promise.reject(new Error('host dead'))
        : new Promise(() => {}),
    );
    const host = createTauriRenderCoreHost({
      invoke,
      onHostDead,
      textMeasurement: inertTextMeasurement(),
    });
    void host.resizeSurface!(200, 200);
    host.registerAsset(1, new Uint8Array([1]));
    host.setCanvasRect!(rect(100));
    await settle();
    expect(onHostDead).toHaveBeenCalledOnce();
    const sent = invoke.mock.calls.length;
    host.registerAsset(2, new Uint8Array([2]));
    void host.resizeSurface!(300, 300);
    await settle();
    expect(invoke).toHaveBeenCalledTimes(sent);
  });

  it('ends its line when the file closes with requests still on the way', async () => {
    const { host, invoke, commands, answer } = openHost();
    host.setCanvasActive!(true);
    void host.resizeSurface!(200, 200);
    void host.applyDeltas(new Uint8Array([5]).buffer);
    host.render(0, 16);
    await answer('set_canvas_active', 'ticket:1');
    const sent = commands().length;
    host.teardown();
    await settle();
    // Only the release of the canvas follows, and it names this host's end.
    expect(commands().slice(sent)).toEqual(['set_canvas_active']);
    const [, args, headers] = invoke.mock.calls.at(-1)!;
    expect(args).toEqual({ active: false, owner: 'ticket:1' });
    const [generation] =
      invoke.mock.calls[0]![2]!['x-crystal-request-order']!.split(':');
    expect(headers).toEqual({
      'x-crystal-request-order': `${generation}:end`,
    });
    // Late answers of a closed file change nothing.
    await answer('resize_surface');
    await answer('frame_commit');
    expect(commands()).toHaveLength(sent + 1);
  });

  it('hides a canvas that stays open without ending its line', async () => {
    const { host, invoke, answer } = openHost();
    host.setCanvasActive!(true);
    await answer('set_canvas_active', 'ticket:1');
    host.setCanvasActive!(false);
    await settle();
    expect(invoke.mock.calls.at(-1)).toEqual([
      'set_canvas_active',
      { active: false, owner: 'ticket:1' },
    ]);
  });

  it('numbers the requests of two hosts apart, the newer one higher', () => {
    const older = openHost();
    const newer = openHost();
    void older.host.resizeSurface!(1, 1);
    void newer.host.resizeSurface!(2, 2);
    older.host.setCanvasRect!(rect(1));
    newer.host.setCanvasRect!(rect(2));
    const [a, b] = [older, newer].map((page) =>
      page.orders().map((order) => order!.split(':').map(Number)),
    );
    expect(a!.map(([, number]) => number)).toEqual([0, 1]);
    expect(b!.map(([, number]) => number)).toEqual([0, 1]);
    expect(b![0]![0]).toBeGreaterThan(a![0]![0]!);
  });
});

describe('the number of a host after the page was loaded again', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** The first number a page gives, loaded when the computer's clock showed `at`. */
  async function firstOfPageLoaded(at: number): Promise<number> {
    vi.resetModules();
    vi.spyOn(performance, 'timeOrigin', 'get').mockReturnValue(at);
    const page =
      await import('../../src/host/render-core/nativeHostGeneration');
    return page.nextHostGeneration();
  }

  it.each([
    ['went on', 1_800_000_060_000],
    ['was set back', 1_799_999_000_000],
  ])('is higher when the clock %s in between', async (_clock, later) => {
    const kept = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    const before = await firstOfPageLoaded(1_800_000_000_000);
    expect(await firstOfPageLoaded(later)).toBeGreaterThan(before);
  });
});
