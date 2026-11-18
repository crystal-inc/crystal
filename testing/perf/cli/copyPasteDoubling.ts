/**
 * Select everything, copy, paste — again and again, so each round doubles the
 * page — over a `.crystal` file opened the way a user opens one. Headless
 * wall-clock timing of each round's copy, paste and the frames that follow;
 * a profiling aid, to be confirmed on the native app.
 *
 *   node --expose-gc --import tsx --import ./cli/rawSvgLoader.mjs \
 *     cli/copyPasteDoubling.ts <file.crystal> [--rounds n] [--profile dir --at k]
 *
 * `--profile dir --at k` writes CPU profiles of round k's copy and paste.
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2];
const flag = (name: string): string | undefined => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const ROUNDS = Number(flag('--rounds') ?? 8);
const PROFILE_DIR = flag('--profile');
const PROFILE_AT = Number(flag('--at') ?? -1);

async function main(): Promise<void> {
  if (!file) throw new Error('usage: copyPasteDoubling.ts <file.crystal>');
  const { installGlobalJsdom } = await import('../src/env/installGlobalJsdom');
  await installGlobalJsdom();
  const [
    { bootEditor },
    { WorkspaceDoc },
    { applyPatch, diff, fromWorkspace, parse, restoreAssets, unpack },
    { nodeSceneTargets },
  ] = await Promise.all([
    import('../src/boot/bootEditor'),
    import('@repo/workspace'),
    import('@repo/crystal-format'),
    import('@repo/engine/scene'),
  ]);

  // Opened as a file: imported into a document of its own, then the editor
  // boots from that document's snapshot.
  const openSnapshot = async () => {
    const unpacked = unpack(new Uint8Array(readFileSync(file)));
    if (!unpacked.ok) throw new Error(unpacked.error);
    const parsed = parse(unpacked.bundle.text, { mode: 'strict' });
    if (!parsed.ok) throw new Error('parse failed');
    const source = await WorkspaceDoc.createEphemeral({
      workspaceId: 'perf-file',
      workspaceName: 'perf-file',
      clientId: 1,
    });
    restoreAssets(source, unpacked.bundle);
    const result = await applyPatch(
      source,
      diff(fromWorkspace(source), parsed.doc),
      { label: 'Import .crystal', authority: { kind: 'user' } },
    );
    if (result.rejected.length > 0)
      console.log(`import rejected ${result.rejected.length} ops`);
    const snapshot = source.captureSnapshot();
    await source.destroy();
    return snapshot;
  };
  const booted = await bootEditor({
    workspaceId: 'perf-file',
    width: 1440,
    height: 900,
    dpr: 1,
    snapshot: await openSnapshot(),
  });
  const graph = booted.doc.getPages()[0]!.sceneGraph;

  const session = PROFILE_DIR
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
  const profiled = async <T>(
    name: string,
    on: boolean,
    run: () => Promise<T>,
  ): Promise<T> => {
    if (!session || !on) return run();
    await post('Profiler.start');
    const value = await run();
    const { profile } = (await post('Profiler.stop')) as { profile: unknown };
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(PROFILE_DIR!, { recursive: true });
    writeFileSync(`${PROFILE_DIR}/${name}.cpuprofile`, JSON.stringify(profile));
    return value;
  };

  /** Frames until the loop sleeps: their count, total and slowest. */
  const settle = () => {
    let frames = 0;
    let slowest = 0;
    const startedAt = performance.now();
    while (booted.pending() > 0 && frames < 20_000) {
      const frameAt = performance.now();
      booted.flushFrames(1);
      slowest = Math.max(slowest, performance.now() - frameAt);
      frames++;
    }
    return { frames, ms: performance.now() - startedAt, slowest };
  };
  const heapMb = (): number => {
    (globalThis as { gc?: () => void }).gc?.();
    return Math.round(process.memoryUsage().heapUsed / 1048576);
  };

  booted.flushFrames(1);
  const opened = settle();
  console.log(
    `opened: nodes ${graph.getAllNodes().size} roots ${graph.getRootIds().length}` +
      `  settle ${opened.ms.toFixed(0)} ms / ${opened.frames} frames  heap ${heapMb()} MB`,
  );
  console.log(
    'round   roots   nodes  select ms  copy ms  paste ms  frames  settle ms  max frame  heap MB',
  );

  for (let round = 0; round < ROUNDS; round++) {
    const profile = round === PROFILE_AT;
    const roots = graph.getRootIds();
    const before = graph.getAllNodes().size;
    let startedAt = performance.now();
    booted.select(nodeSceneTargets(roots));
    booted.flushFrames(1);
    const selectMs = performance.now() - startedAt;

    const copyMs = await profiled(`round${round}-copy`, profile, async () => {
      const at = performance.now();
      window.dispatchEvent(new window.Event('copy'));
      return performance.now() - at;
    });

    const pasteMs = await profiled(`round${round}-paste`, profile, async () => {
      const at = performance.now();
      window.dispatchEvent(new window.Event('paste'));
      // The paste is an async command: wait until the copies are in the page.
      const deadline = at + 30 * 60_000;
      while (graph.getAllNodes().size <= before) {
        if (performance.now() > deadline) throw new Error('paste never landed');
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      return performance.now() - at;
    });

    startedAt = performance.now();
    const settled = await profiled(`round${round}-settle`, profile, async () =>
      settle(),
    );
    console.log(
      [
        String(round).padStart(5),
        String(roots.length).padStart(7),
        String(graph.getAllNodes().size).padStart(7),
        selectMs.toFixed(0).padStart(10),
        copyMs.toFixed(0).padStart(8),
        pasteMs.toFixed(0).padStart(9),
        String(settled.frames).padStart(7),
        settled.ms.toFixed(0).padStart(10),
        settled.slowest.toFixed(0).padStart(10),
        String(heapMb()).padStart(8),
      ].join(' '),
    );
  }
  await booted.destroy();
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
