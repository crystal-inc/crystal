/**
 * Wall-clock timing of real gestures over a huge scene, headless. Not a gate
 * and not a counter: a profiling aid that says which step of a gesture costs
 * milliseconds on the TypeScript side, to be confirmed on the native app.
 *
 *   node --import tsx --import ./cli/rawSvgLoader.mjs cli/timeHugeScene.ts [cells]
 *   node --cpu-prof --cpu-prof-dir=<dir> …   for a profile of the same run
 */
import type { Script, Step } from '../src/script/types';

const CELLS = Number(process.argv[2] ?? 100_000);

async function main(): Promise<void> {
  const { installGlobalJsdom } = await import('../src/env/installGlobalJsdom');
  await installGlobalJsdom();
  const [{ bootEditor }, { runScript }, { buildMixed }] = await Promise.all([
    import('../src/boot/bootEditor'),
    import('../src/script/runScript'),
    import('@repo/product/bench'),
  ]);

  // `--heap-load <file>` samples allocations from boot until the scene has
  // settled and writes what is STILL retained then, by allocation site.
  const heapLoadFlag = process.argv.indexOf('--heap-load');
  const heapLoadFile =
    heapLoadFlag >= 0 ? process.argv[heapLoadFlag + 1] : null;
  const loadSession = heapLoadFile
    ? new (await import('node:inspector')).Session()
    : null;
  const loadPost = (method: string, params?: object): Promise<unknown> =>
    new Promise((resolve, reject) =>
      loadSession!.post(
        method,
        params,
        (error: Error | null, result: unknown) =>
          error ? reject(error) : resolve(result),
      ),
    );
  if (loadSession) {
    loadSession.connect();
    await loadPost('HeapProfiler.startSampling', { samplingInterval: 16384 });
  }

  // `--backend compact` runs the document on the compact store instead of Yjs.
  const backendFlag = process.argv.indexOf('--backend');
  if (backendFlag >= 0) {
    const { configureWorkspaceBackend } = await import('@repo/workspace');
    configureWorkspaceBackend(
      process.argv[backendFlag + 1] === 'compact' ? 'compact' : 'yjs',
    );
  }
  // `--reopen` builds the modern scene in a document of its own first and
  // boots the editor from its snapshot: a file being opened, where the editor
  // never saw the scene being written.
  const reopenId =
    process.argv.includes('--reopen') && process.argv.includes('--modern')
      ? process.argv[process.argv.indexOf('--modern') + 1]!
      : null;
  // A function of its own: a local of `main` would keep the source document
  // alive for the whole run, and the run would measure two documents.
  const buildReopenSnapshot = async (
    sceneId: string,
  ): Promise<NonNullable<Parameters<typeof bootEditor>[0]['snapshot']>> => {
    const [
      { WorkspaceDoc },
      { populateModernBench },
      { modernBenchResourceBundle },
      fs,
    ] = await Promise.all([
      import('@repo/workspace'),
      import('@repo/product/bench/modern'),
      import('@repo/product/bench/modern-resources'),
      import('node:fs'),
    ]);
    const asset = (path: string): Uint8Array =>
      new Uint8Array(
        fs.readFileSync(
          new URL(
            `../../../packages/client/product/src/assets/${path}`,
            import.meta.url,
          ),
        ),
      );
    // `--authored`: the scene is written under a running editor first, as a
    // user's file is, so the snapshot holds the geometry that editor settled
    // and published. Without it the snapshot is the builder's own boxes.
    const authoring = process.argv.includes('--authored')
      ? await bootEditor({
          workspaceId: 'perf-huge',
          width: 1200,
          height: 800,
          dpr: 1,
        })
      : null;
    const source =
      authoring?.doc ??
      (await WorkspaceDoc.createEphemeral({
        workspaceId: 'perf-huge',
        workspaceName: 'perf-huge',
        clientId: 1,
      }));
    await populateModernBench(
      source,
      sceneId as Parameters<typeof populateModernBench>[1],
      modernBenchResourceBundle({
        photo: asset('img/sample-profile.jpg'),
        background: asset('img/bg.png'),
        font: asset('fonts/InterVariable.ttf'),
      }),
      { reset: true },
    );
    const heapNow = (): number => {
      (globalThis as { gc?: () => void }).gc?.();
      (globalThis as { gc?: () => void }).gc?.();
      return Math.round(process.memoryUsage().heapUsed / 1048576);
    };
    if (authoring) {
      const startedAt = performance.now();
      let frames = 0;
      authoring.flushFrames(1);
      while (authoring.pending() > 0 && frames++ < 200_000)
        authoring.flushFrames(1);
      console.log(
        `reopen: authored and settled in ${Math.round(performance.now() - startedAt)} ms`,
      );
    }
    console.log(`reopen: source document live ${heapNow()} MB`);
    const snapshot = source.captureSnapshot();
    if (authoring) await authoring.destroy();
    else await source.destroy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const closedFlag = process.argv.indexOf('--snapshot-closed');
    if (closedFlag >= 0) {
      heapNow();
      (await import('node:v8')).writeHeapSnapshot(
        process.argv[closedFlag + 1]!,
      );
    }
    console.log(
      `reopen: after closing the source ${heapNow()} MB` +
        `  snapshot ${Math.round(snapshot.update.byteLength / 1048576)} MB`,
    );
    return snapshot;
  };
  const reopenSnapshot = reopenId
    ? await buildReopenSnapshot(reopenId)
    : undefined;
  const booted = await bootEditor({
    workspaceId: 'perf-huge',
    width: 1200,
    height: 800,
    dpr: 1,
    snapshot: reopenSnapshot,
  });
  const graph = booted.doc.getPages()[0]!.sceneGraph;
  const timed = (run: () => void): number => {
    const startedAt = performance.now();
    run();
    return performance.now() - startedAt;
  };
  const stats = (values: number[]): string => {
    const sorted = [...values].sort((a, b) => a - b);
    const at = (p: number) =>
      sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
    return `p50 ${at(0.5).toFixed(1)} p95 ${at(0.95).toFixed(1)} max ${at(1).toFixed(1)}`;
  };
  const time = async (label: string, run: () => unknown): Promise<void> => {
    const startedAt = performance.now();
    await run();
    const ms = performance.now() - startedAt;
    console.log(
      `${label.padEnd(34)} ${ms.toFixed(1).padStart(10)} ms   selected ${booted.selectionCount()}`,
    );
  };

  // `--modern <sceneId>` measures the realistic scene instead: boards of
  // auto-layout cards, text, images, component instances and tokens.
  // `--snapshot <prefix>` writes a heap snapshot before the scene is built
  // and after it has loaded, so their difference is the scene's own cost.
  const snapshotFlag = process.argv.indexOf('--snapshot');
  const snapshotPrefix =
    snapshotFlag >= 0 ? process.argv[snapshotFlag + 1]! : null;
  const writeSnapshot = async (name: string): Promise<void> => {
    if (!snapshotPrefix) return;
    const v8 = await import('node:v8');
    (globalThis as { gc?: () => void }).gc?.();
    v8.writeHeapSnapshot(`${snapshotPrefix}.${name}.heapsnapshot`);
  };
  await writeSnapshot('before');
  const modernFlag = process.argv.indexOf('--modern');
  const modernId = modernFlag >= 0 ? process.argv[modernFlag + 1]! : null;
  if (modernId && reopenId) {
    console.log(`reopened ${modernId} from its snapshot`);
  } else if (modernId) {
    const [{ populateModernBench }, { modernBenchResourceBundle }, fs] =
      await Promise.all([
        import('@repo/product/bench/modern'),
        import('@repo/product/bench/modern-resources'),
        import('node:fs'),
      ]);
    const asset = (path: string): Uint8Array =>
      new Uint8Array(
        fs.readFileSync(
          new URL(
            `../../../packages/client/product/src/assets/${path}`,
            import.meta.url,
          ),
        ),
      );
    await time(`build ${modernId}`, () =>
      populateModernBench(
        booted.doc,
        modernId as Parameters<typeof populateModernBench>[1],
        modernBenchResourceBundle({
          photo: asset('img/sample-profile.jpg'),
          background: asset('img/bg.png'),
          font: asset('fonts/InterVariable.ttf'),
        }),
        { reset: true },
      ),
    );
  } else {
    await time(`build mixed (${CELLS} cells)`, () =>
      booted.doc.atomic('Build', () => buildMixed(graph, CELLS)),
    );
  }
  console.log(
    `nodes ${graph.getAllNodes().size} roots ${graph.getRootIds().length}`,
  );
  await time('first frame (bulk)', () => booted.flushFrames(1));
  // A large page streams in over many frames; nothing after this may be billed
  // for roots that are still arriving.
  let streamFrames = 0;
  const streamMs: number[] = [];
  await time('stream-in until quiet', () => {
    while (booted.pending() > 0 && streamFrames < 200_000) {
      streamMs.push(timed(() => booted.flushFrames(1)));
      streamFrames++;
    }
  });
  console.log(
    `  stream frames ${streamFrames}` +
      (streamMs.length ? `   frame ${stats(streamMs)}` : ''),
  );

  const memory = (label: string): void => {
    (globalThis as { gc?: () => void }).gc?.();
    const { heapUsed, rss, arrayBuffers } = process.memoryUsage();
    const mb = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;
    console.log(
      `memory ${label}: heap ${mb(heapUsed)}  buffers ${mb(arrayBuffers)}  rss ${mb(rss)}`,
    );
  };
  memory('after load');
  await writeSnapshot('after');
  if (loadSession && heapLoadFile) {
    const { profile } = (await loadPost('HeapProfiler.stopSampling')) as {
      profile: unknown;
    };
    (await import('node:fs')).writeFileSync(
      heapLoadFile,
      JSON.stringify(profile),
    );
    loadSession.disconnect();
  }

  const step = (entry: Step): Promise<unknown> =>
    runScript(booted, { id: 'huge', scene: 'none', steps: [entry] } as Script);
  const settle: Step = { kind: 'settle', phase: 'settle', maxFrames: 600 };

  // `--profile <dir>` writes one CPU profile per gesture.
  const profileFlag = process.argv.indexOf('--profile');
  const profileDir = profileFlag >= 0 ? process.argv[profileFlag + 1] : null;
  const session = profileDir
    ? new (await import('node:inspector')).Session()
    : null;
  session?.connect();
  const post = (method: string, params?: object): Promise<unknown> =>
    new Promise((resolve, reject) =>
      session!.post(method, params, (error: Error | null, result: unknown) =>
        error ? reject(error) : resolve(result),
      ),
    );
  if (session) await post('Profiler.enable');
  const profiled = async (
    label: string,
    run: () => Promise<void>,
  ): Promise<void> => {
    if (!session || !profileDir) return run();
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(profileDir, { recursive: true });
    const file = `${profileDir}/${label.replace(/[^a-z0-9]+/gi, '-')}`;
    // `--heap` samples allocations instead of CPU time.
    if (process.argv.includes('--heap')) {
      await post('HeapProfiler.startSampling', {
        samplingInterval: 4096,
        includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      });
      await run();
      const { profile } = (await post('HeapProfiler.stopSampling')) as {
        profile: unknown;
      };
      writeFileSync(`${file}.heapprofile`, JSON.stringify(profile));
      return;
    }
    await post('Profiler.start');
    await run();
    const { profile } = (await post('Profiler.stop')) as { profile: unknown };
    writeFileSync(`${file}.cpuprofile`, JSON.stringify(profile));
  };

  const dispatch = (
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    x: number,
    y: number,
    buttons: number,
  ): void => {
    const Ctor =
      (window as unknown as { PointerEvent?: typeof MouseEvent })
        .PointerEvent ?? window.MouseEvent;
    const event = new Ctor(type, {
      clientX: x,
      clientY: y,
      button: 0,
      buttons,
      bubbles: true,
      cancelable: true,
    });
    for (const [key, value] of [
      ['pointerId', 1],
      ['isPrimary', true],
      ['pointerType', 'mouse'],
    ] as const) {
      Object.defineProperty(event, key, { value, configurable: true });
    }
    booted.canvas.dispatchEvent(event);
  };
  /**
   * One gesture, split the way a user feels it: the press, each move (the
   * event's own dispatch, then the frame it woke), and the release.
   */
  const gesture = async (
    label: string,
    from: [number, number],
    to: [number, number],
    moves: number,
    hover = false,
  ): Promise<void> => {
    await gestureBody(label, from, to, moves, hover);
  };
  const gestureBody = async (
    label: string,
    from: [number, number],
    to: [number, number],
    moves: number,
    hover: boolean,
  ): Promise<void> => {
    const buttons = hover ? 0 : 1;
    let downMs = 0;
    let downFrameMs = 0;
    if (!hover) {
      await profiled(`${label} press`, async () => {
        downMs = timed(() => dispatch('pointerdown', from[0], from[1], 1));
        downFrameMs = timed(() => booted.flushFrames(1));
      });
    }
    const eventMs: number[] = [];
    const frameMs: number[] = [];
    await profiled(`${label} moves`, async () => {
      for (let move = 1; move <= moves; move++) {
        const t = move / moves;
        const x = from[0] + (to[0] - from[0]) * t;
        const y = from[1] + (to[1] - from[1]) * t;
        eventMs.push(timed(() => dispatch('pointermove', x, y, buttons)));
        frameMs.push(timed(() => booted.flushFrames(1)));
      }
    });
    let upMs = 0;
    let upFrameMs = 0;
    if (!hover) {
      await profiled(`${label} release`, async () => {
        upMs = timed(() => dispatch('pointerup', to[0], to[1], 0));
        const startedAt = performance.now();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        booted.flushFrames(1);
        upFrameMs = performance.now() - startedAt;
      });
    }
    console.log(`\n${label}   selected ${booted.selectionCount()}`);
    if (!hover) {
      console.log(
        `  press    event ${downMs.toFixed(1)} ms   frame ${downFrameMs.toFixed(1)} ms`,
      );
    }
    console.log(
      `  1st move event ${eventMs[0]!.toFixed(1)} ms   frame ${frameMs[0]!.toFixed(1)} ms`,
    );
    console.log(`  moves    event ${stats(eventMs.slice(1))}`);
    console.log(`           frame ${stats(frameMs.slice(1))}`);
    if (!hover) {
      console.log(
        `  release  event ${upMs.toFixed(1)} ms   commit+frame ${upFrameMs.toFixed(1)} ms`,
      );
    }
  };

  await time('camera → 1.0', () =>
    step({ kind: 'camera', phase: 'c', x: 0, y: 0, scale: 1, frames: 3 }),
  );
  // `--pan` drives trackpad-rate wheel streams (one event per frame) and
  // stops: pans at three zooms, then a zoom out and in with Meta held.
  // With `--profile <dir> --heap` each stream records EVERY allocation it
  // made, collected or not — what decides how often a full GC comes.
  if (process.argv.includes('--pan')) {
    const wheel = (deltaX: number, deltaY: number, metaKey: boolean): void => {
      booted.canvas.dispatchEvent(
        new window.WheelEvent('wheel', {
          clientX: 300,
          clientY: 250,
          deltaX,
          deltaY,
          deltaMode: 0,
          metaKey,
          ctrlKey: false,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    const stream = async (
      label: string,
      events: number,
      deltaX: number,
      deltaY: number,
      metaKey = false,
    ): Promise<void> => {
      const frameMs: number[] = [];
      const before = process.memoryUsage().heapUsed;
      await profiled(label, async () => {
        for (let event = 0; event < events; event++) {
          frameMs.push(
            timed(() => {
              wheel(deltaX, deltaY, metaKey);
              booted.flushFrames(1);
            }),
          );
        }
      });
      const grew = (process.memoryUsage().heapUsed - before) / 1048576;
      console.log(
        `${label.padEnd(12)} event+frame ${stats(frameMs)}   heapUsed ${grew >= 0 ? '+' : ''}${grew.toFixed(1)} MB`,
      );
    };
    await stream('pan @1', 360, 10, 14);
    await step({
      kind: 'camera',
      phase: 'c',
      x: 0,
      y: 0,
      scale: 0.1,
      frames: 3,
    });
    await stream('pan @0.1', 360, 10, 14);
    await step({
      kind: 'camera',
      phase: 'c',
      x: 0,
      y: 0,
      scale: 0.02,
      frames: 3,
    });
    await stream('pan @0.02', 360, 4, 14);
    await step({ kind: 'camera', phase: 'c', x: 0, y: 0, scale: 1, frames: 3 });
    await stream('zoom-out', 270, 0, 4, true);
    await stream('zoom-in', 270, 0, -4, true);
    booted.destroy();
    return;
  }
  await gesture('hover @1', [100, 100], [700, 500], 60, true);
  await gesture('drag ONE @1', [50, 50], [170, 110], 60);
  await time('settle', () => step(settle));
  // `--single` stops here: one element, the edit every user makes.
  if (process.argv.includes('--single')) {
    memory('after single drag');
    await booted.destroy();
    return;
  }
  await time('pan 60 frames @1', async () => {
    for (let frame = 1; frame <= 60; frame++) {
      await step({
        kind: 'camera',
        phase: 'p',
        x: -frame * 40,
        y: -frame * 40,
        scale: 1,
        frames: 1,
      });
    }
  });
  await time('zoom 60 frames 1→0.05', async () => {
    for (let frame = 1; frame <= 60; frame++) {
      await step({
        kind: 'camera',
        phase: 'z',
        x: 0,
        y: 0,
        scale: Math.pow(0.05, frame / 60),
        frames: 1,
      });
    }
  });

  if (modernId) {
    // Boards sit on a 1480 × 1940 grid, ten to a row, under a library band.
    const boards = graph.getRootIds().length;
    const fitModern = Math.min(
      1100 / 14_800,
      650 / (Math.ceil(boards / 10) * 1940 + 900),
    );
    const origin = { x: 20, y: 60 };
    await time(`camera → fit (${fitModern.toFixed(5)})`, () =>
      step({
        kind: 'camera',
        phase: 'c',
        ...origin,
        scale: fitModern,
        frames: 3,
      }),
    );
    await gesture('marquee ALL boards', [1190, 790], [1, 1], 20);
    await time('settle', () => step(settle));
    // Inside the first board: a press there carries the selection. A press on
    // the board's own corner lands on the selection's resize handle instead.
    // On a huge scene the first board is only a few pixels from the box's
    // corner, so the press goes to a board in the middle of the grid instead.
    const midRow = Math.floor(Math.ceil(boards / 10) / 2);
    const grab: [number, number] = [
      origin.x + (5 * 1480 + 650) * fitModern,
      origin.y + (900 + midRow * 1940 + 900) * fitModern,
    ];
    await gesture('drag ALL boards', grab, [grab[0] + 60, grab[1] + 60], 30);
    await time('settle after drop', () => step(settle));
    await gesture(
      'drag ALL boards again',
      [grab[0] + 60, grab[1] + 60],
      grab,
      30,
    );
    await time('settle after drop', () => step(settle));
    const corner: [number, number] = [
      origin.x + 10 * fitModern + 1,
      origin.y + 8 * fitModern + 1,
    ];
    await gesture(
      'resize ALL boards (corner handle)',
      corner,
      [corner[0] + 30, corner[1] + 30],
      10,
    );
    await time('settle after resize', () => step(settle));
    await booted.destroy();
    return;
  }

  // Everything: the scene is 5600 wide and 140 * cells / 40 tall.
  const sceneHeight = (CELLS / 40) * 140;
  const fit = Math.min(1100 / 5600, 700 / sceneHeight);
  await time(`camera → fit (${fit.toFixed(5)})`, () =>
    step({ kind: 'camera', phase: 'c', x: 20, y: 20, scale: fit, frames: 3 }),
  );
  await gesture('marquee ALL', [1190, 790], [1, 1], 20);
  await time('settle', () => step(settle));
  await time('camera → 0.02', () =>
    step({ kind: 'camera', phase: 'c', x: 0, y: 0, scale: 0.02, frames: 3 }),
  );
  await gesture('drag ALL @0.02', [57, 57], [117, 117], 30);
  await time('settle after drop', () => step(settle));
  await gesture('drag ALL again', [117, 117], [57, 57], 30);
  await time('settle after drop', () => step(settle));
  if (!process.argv.includes('--no-delete')) {
    await time('Delete ALL', () =>
      step({ kind: 'key', phase: 'k', key: 'Delete' } as Step),
    );
    await time('settle', () => step(settle));
  }
  await booted.destroy();
}

void main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
