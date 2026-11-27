/**
 * Wall-clock spans of OPENING a large document headlessly, the way the editor
 * meets a file: the scene is built in a document of its own, captured, and
 * the editor boots from that snapshot. Not a gate: a profiling aid that names
 * every synchronous span over 50 ms (hydration, engine init, each frame).
 *
 *   node --import tsx --import ./cli/rawSvgLoader.mjs cli/measureOpen.ts \
 *     [--modern modern-10k | --bench real-file | --mixed 10000 |
 *      --capture <layer tree .json>] [--authored]
 *     [--wasm <render-core dist>] [--fonts-after]
 *     [--profile <file.cpuprofile> [--profile-fonts]]
 *
 * `--capture` imports a captured web page as Import from web does;
 * `--authored` writes the scene under a running editor first, so the file
 * holds the geometry an editor settled; `--wasm` measures text in a real
 * surfaceless render-core as the native host does (without it, the counting
 * host measures no text and the dominant open cost is invisible);
 * `--fonts-after` registers the page's faces once it is open.
 */
const SPAN_MS = 50;

async function main(): Promise<void> {
  const { installGlobalJsdom } = await import('../src/env/installGlobalJsdom');
  await installGlobalJsdom();
  const [{ bootEditor }, { WorkspaceDoc }, fs, inspector] = await Promise.all([
    import('../src/boot/bootEditor'),
    import('@repo/workspace'),
    import('node:fs'),
    import('node:inspector'),
  ]);
  const arg = (name: string): string | null => {
    const at = process.argv.indexOf(name);
    return at >= 0 ? (process.argv[at + 1] ?? null) : null;
  };

  // `--wasm <render-core dist>`: measure text synchronously in a surfaceless
  // render-core, as the native host does, with Inter as the fallback face.
  const wasmDir = arg('--wasm');
  const decorateHost = wasmDir ? await measurementHost(wasmDir) : undefined;
  // `--authored`: the scene is written under a running editor, as a user's
  // file is, so the snapshot holds the geometry that editor settled.
  const authoring = process.argv.includes('--authored')
    ? await bootEditor({
        workspaceId: 'perf-open',
        width: 1200,
        height: 800,
        dpr: 1,
        decorateHost,
      })
    : null;
  const source =
    authoring?.doc ??
    (await WorkspaceDoc.createEphemeral({
      workspaceId: 'perf-open',
      workspaceName: 'perf-open',
      clientId: 1,
    }));
  const modernId = arg('--modern');
  const captureFile = arg('--capture');
  if (captureFile) {
    // A captured web page, imported the way Import from web imports it.
    const [{ convertWebLayersToSourceIR }, { finalizeSourceImport }] =
      await Promise.all([
        import('@repo/workspace/web-import'),
        import('@repo/workspace/operations'),
      ]);
    const tree = JSON.parse(fs.readFileSync(captureFile, 'utf8'));
    const ir = await convertWebLayersToSourceIR(tree);
    await finalizeSourceImport(source, ir, { label: 'Import' });
  } else if (modernId) {
    const [{ populateModernBench }, { modernBenchResourceBundle }] =
      await Promise.all([
        import('@repo/product/bench/modern'),
        import('@repo/product/bench/modern-resources'),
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
    await populateModernBench(
      source,
      modernId as Parameters<typeof populateModernBench>[1],
      modernBenchResourceBundle({
        photo: asset('img/sample-profile.jpg'),
        background: asset('img/bg.png'),
        font: asset('fonts/InterVariable.ttf'),
      }),
      { reset: true },
    );
  } else if (arg('--bench')) {
    const { buildBenchScene } = await import('@repo/product/bench');
    await source.atomic('Build', () =>
      buildBenchScene(
        source.getPages()[0]!.sceneGraph,
        arg('--bench') as Parameters<typeof buildBenchScene>[1],
      ),
    );
  } else {
    const { buildMixed } = await import('@repo/product/bench');
    const cells = Number(arg('--mixed') ?? 10_000);
    await source.atomic('Build', () =>
      buildMixed(source.getPages()[0]!.sceneGraph, cells),
    );
  }
  if (authoring) {
    let frames = 0;
    authoring.flushFrames(1);
    while (authoring.pending() > 0 && frames++ < 200_000)
      authoring.flushFrames(1);
  }
  const snapshot = source.captureSnapshot();
  if (authoring) await authoring.destroy();
  else await source.destroy();
  console.log(
    `snapshot ${(snapshot.update.byteLength / 1048576).toFixed(1)} MB`,
  );

  const profileFile = arg('--profile');
  const session = profileFile ? new inspector.Session() : null;
  const post = (method: string, params?: object): Promise<unknown> =>
    new Promise((resolve, reject) =>
      session!.post(method, params, (error: Error | null, result: unknown) =>
        error ? reject(error) : resolve(result),
      ),
    );
  if (session) {
    session.connect();
    await post('Profiler.enable');
    await post('Profiler.setSamplingInterval', { interval: 200 });
    if (!process.argv.includes('--profile-fonts')) await post('Profiler.start');
  }

  // Owner attribution: wall time of the named methods, summed per span
  // (outermost call only, so a recursive or nested owner counts once).
  const owners = new Map<string, number>();
  const wrap = (
    label: string,
    proto: Record<string, unknown>,
    methods: readonly string[],
  ): void => {
    for (const method of methods) {
      const original = proto[method] as (...a: unknown[]) => unknown;
      if (typeof original !== 'function') continue;
      let depth = 0;
      proto[method] = function (this: unknown, ...args: unknown[]) {
        if (depth++ > 0) {
          try {
            return original.apply(this, args);
          } finally {
            depth--;
          }
        }
        const startedAt = performance.now();
        try {
          return original.apply(this, args);
        } finally {
          depth--;
          const key = `${label}.${method}`;
          owners.set(
            key,
            (owners.get(key) ?? 0) + performance.now() - startedAt,
          );
        }
      };
    }
  };
  // Owners are reached by path: a profiling aid, not a harness measurement,
  // so it may look past the injection seam (see the README's boundary rule).
  const r = '../../../packages/renderer/src/';
  const [geo, spatial, binding, serializer, systemsMod, ws] = await Promise.all(
    [
      import(`${r}systems/SceneGeometryProjection.ts`),
      import(`${r}systems/SpatialIndexSystem.ts`),
      import(`${r}render-core/engine/RenderCoreGraphBinding.ts`),
      import(`${r}render-core/delta/DeltaSerializerV2.ts`),
      import(`${r}systems/SystemLayer.ts`),
      import('@repo/workspace'),
    ],
  );
  wrap('geometry', geo.SceneGeometrySystem.prototype, ['init', 'update']);
  wrap('spatial', spatial.SpatialIndexSystem.prototype, ['init', 'update']);
  wrap('binding', binding.RenderCoreGraphBinding.prototype, [
    'pushDelta',
    'serializeChrome',
  ]);
  wrap('serializer', serializer.DeltaSerializerV2.prototype, [
    'serializeBulk',
    'serialize',
  ]);
  wrap('systems', systemsMod.SystemLayer.prototype, ['update', 'initAll']);
  wrap('doc', ws.WorkspaceDoc as unknown as Record<string, unknown>, [
    'createEphemeralFromSnapshot',
  ]);

  const spans: { label: string; ms: number; owners: Map<string, number> }[] =
    [];
  const timed = <T>(label: string, run: () => T | Promise<T>) =>
    (async () => {
      owners.clear();
      const startedAt = performance.now();
      const value = await run();
      spans.push({
        label,
        ms: performance.now() - startedAt,
        owners: new Map(owners),
      });
      return value;
    })();

  // Longest synchronous span: gaps between macrotask turns while opening.
  const gaps: number[] = [];
  let probing = true;
  let lastTurn = performance.now();
  const probe = (): void => {
    const now = performance.now();
    gaps.push(now - lastTurn);
    lastTurn = now;
    if (probing) setTimeout(probe, 0);
  };
  setTimeout(probe, 0);
  await new Promise((resolve) => setTimeout(resolve, 5));

  const openedAt = performance.now();
  const booted = await timed('open + engine init', () =>
    bootEditor({
      workspaceId: 'perf-open',
      width: 1200,
      height: 800,
      dpr: 1,
      snapshot,
      decorateHost,
    }),
  );
  const graph = booted.doc.getPages()[0]!.sceneGraph;
  console.log(`nodes ${graph.getAllNodes().size}`);

  let frame = 0;
  while (frame < 20_000) {
    // A frame is its own macrotask, as requestAnimationFrame is.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await timed(`frame ${frame}`, () => booted.flushFrames(1));
    frame++;
    if (booted.pending() === 0) break;
  }
  const totalMs = performance.now() - openedAt;
  // `--fonts-after`: the page's own faces arrive once it is open, as a
  // product font load resolves after the first projection.
  if (process.argv.includes('--fonts-after')) {
    const registry = await import('@repo/renderer');
    const bytes = fs.readFileSync(
      new URL(
        '../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
        import.meta.url,
      ),
    );
    if (session && process.argv.includes('--profile-fonts'))
      await post('Profiler.start');
    for (const weight of [400, 700]) {
      await registry.registerFont('Arial', bytes.buffer.slice(0), { weight });
      let after = 0;
      do {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await timed(`font ${weight} frame ${after}`, () =>
          booted.flushFrames(1),
        );
      } while (booted.pending() > 0 && ++after < 2000);
    }
  }
  probing = false;
  const longGaps = gaps.filter((g) => g > SPAN_MS).map((g) => Math.round(g));
  console.log(
    `macrotask gaps > ${SPAN_MS} ms: ${longGaps.join(', ') || 'none'}`,
  );

  if (session && profileFile) {
    const { profile } = (await post('Profiler.stop')) as { profile: unknown };
    fs.writeFileSync(profileFile, JSON.stringify(profile));
  }

  const fontMs = spans.filter((s) => s.label.startsWith('font'));
  if (fontMs.length > 0)
    console.log(
      `font frames ${fontMs.length}  sum ${Math.round(fontMs.reduce((a, s) => a + s.ms, 0))} ms  ` +
        `longest ${Math.round(Math.max(...fontMs.map((s) => s.ms)))} ms`,
    );
  const frameMs = spans.filter((s) => s.label.startsWith('frame'));
  console.log(
    `frames ${frameMs.length}  total ${Math.round(totalMs)} ms  ` +
      `frames-sum ${Math.round(frameMs.reduce((a, s) => a + s.ms, 0))} ms`,
  );
  for (const span of spans) {
    if (span.ms <= SPAN_MS) continue;
    console.log(
      `  ${span.label.padEnd(24)} ${span.ms.toFixed(1).padStart(8)} ms`,
    );
    for (const [owner, ms] of [...span.owners].sort((a, b) => b[1] - a[1]))
      if (ms > 5)
        console.log(
          `      ${owner.padEnd(36)} ${ms.toFixed(1).padStart(8)} ms`,
        );
  }
  await booted.destroy();
}

type Host = import('@repo/renderer/render-core/RenderCoreHost').RenderCoreHost;

async function measurementHost(distDir: string): Promise<(host: Host) => Host> {
  const fs = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const [channel, fontChannel, registry] = await Promise.all([
    import('@repo/renderer/render-core/readback/TextLayoutMetricsChannel'),
    import('@repo/renderer/render-core/channels/registerFont'),
    import('@repo/renderer'),
  ]);
  const factory = (
    (await import(pathToFileURL(`${distDir}/render_core.js`).href)) as {
      default: (arg: object) => Promise<Record<string, unknown>>;
    }
  ).default;
  const mod = (await factory({
    wasmBinary: fs.readFileSync(`${distDir}/render_core.wasm`),
  })) as Record<string, (...a: number[]) => number> & { HEAPU8: Uint8Array };
  const heap = {
    _malloc: (n: number) => mod._malloc!(n),
    _free: (p: number) => mod._free!(p),
    get HEAPU8(): Uint8Array {
      return mod.HEAPU8;
    },
  };
  const metrics = {
    ...heap,
    get HEAPU8(): Uint8Array {
      return mod.HEAPU8;
    },
    _text_layout_metrics: (...a: number[]) =>
      mod._measure_text_layout_metrics!(...a),
    _text_layout_metrics_len: () => mod._measure_text_layout_metrics_len!(),
    _text_layout_payload_snapshot: (...a: number[]) =>
      mod._measure_text_layout_snapshot!(...a),
    _text_layout_payload_snapshot_len: () =>
      mod._measure_text_layout_snapshot_len!(),
  };
  const fonts = {
    ...heap,
    get HEAPU8(): Uint8Array {
      return mod.HEAPU8;
    },
    _register_font: (...a: number[]) => mod._measure_register_font!(...a),
    _unregister_font: () => {},
  };
  const inter = fs.readFileSync(
    new URL(
      '../../../packages/client/product/src/assets/fonts/InterVariable.ttf',
      import.meta.url,
    ),
  );
  for (const weight of [400, 700])
    await registry.registerFont('Inter', inter.buffer.slice(0), {
      weight,
      isFallback: true,
    });
  return (host) => ({
    ...host,
    textLayoutMetrics: channel.createRenderCoreTextLayoutMetricsTransport(
      metrics as never,
    ),
    textLayoutSnapshot: channel.createRenderCoreTextLayoutSnapshotTransport(
      metrics as never,
    ),
    registerFont(familyId, faceId, bytes, opts) {
      fontChannel.registerFont(fonts as never, familyId, faceId, bytes, opts);
      host.registerFont(familyId, faceId, bytes, opts);
    },
  });
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
