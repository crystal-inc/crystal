/**
 * How much live memory a document alone holds — no editor, no canvas — per
 * backend. A measurement aid for the canvas performance work.
 *
 *   node --expose-gc --import tsx --import ./cli/rawSvgLoader.mjs \
 *     cli/measureDocumentMemory.ts modern-10k [yjs|compact]
 */
const sceneId = process.argv[2] ?? 'modern-10k';
const backend = (process.argv[3] ?? 'yjs') as 'yjs' | 'compact';

function heapMb(): number {
  (globalThis as { gc?: () => void }).gc?.();
  (globalThis as { gc?: () => void }).gc?.();
  return Math.round(process.memoryUsage().heapUsed / 1048576);
}

async function main(): Promise<void> {
  const { installGlobalJsdom } = await import('../src/env/installGlobalJsdom');
  await installGlobalJsdom();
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
  const before = heapMb();
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: `mem-${sceneId}-${backend}`,
    workspaceName: sceneId,
    backend,
  });
  await populateModernBench(
    doc,
    sceneId as Parameters<typeof populateModernBench>[1],
    modernBenchResourceBundle({
      photo: asset('img/sample-profile.jpg'),
      background: asset('img/bg.png'),
      font: asset('fonts/InterVariable.ttf'),
    }),
    { reset: true },
  );
  const graph = doc.getPages()[0]!.sceneGraph;
  const nodes = graph.getAllNodes().size;
  const withHistory = heapMb();
  doc.undo.clear();
  const settled = heapMb();
  console.log(
    JSON.stringify({
      sceneId,
      backend: doc.backend,
      nodes,
      baselineMb: before,
      withHistoryMb: withHistory,
      documentMb: settled - before,
      kbPerNode: Math.round(((settled - before) * 1024) / nodes),
      snapshotMb: Math.round(doc.captureSnapshot().update.byteLength / 1048576),
    }),
  );
  await doc.destroy();
}

void main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
