import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MODERN_BENCH_SCENES,
  MODERN_BENCH_VERSION,
} from '../../../../client/product/src/features/editor/bench/modern/catalog';
import { modernBenchResourceBundle } from '../../../../client/product/src/features/editor/bench/modern/modernBenchResources';
import { populateModernBench } from '../../../../client/product/src/features/editor/bench/modern/populateModernBench';
import { resolveWorkSurfaceColor } from '../../../../client/product/src/shared/work-surface';
import { fontTupleKey } from '../../../../engine/src/nodes/text/fontTupleKey';
import { LocalScene } from '../../../../engine/src/scene/LocalScene';
import { cssToRgb24 } from '../../../../paint/src/conversions/output';
import { AssetRegistry } from '../../../../renderer/src/render-core/channels/assetRegistry';
import { DeltaSerializerV2 } from '../../../../renderer/src/render-core/delta/DeltaSerializerV2';
import { WireFontIds } from '../../../../renderer/src/render-core/delta/wireFontIds';
import { renderCoreCamera } from '../../../../renderer/src/render-core/engine/RenderCoreViewportPublisher';
import {
  DELTA_V2_VERSION,
  HEADER_OFFSETS,
} from '../../../../renderer/src/render-core/generated/deltaLayoutV2';
import { setIdGenerator } from '../../../../shared/src/utils/id';
import {
  DEFAULT_PAGE_CANVAS_COLOR,
  WorkspaceDoc,
} from '../../../../workspace/src/index';

const requested = process.argv[3] ?? 'modern-100k';
if (requested !== 'modern-100k' && requested !== 'modern-10k') {
  throw new Error('Choose modern-100k or modern-10k');
}
const scene = requested;
const productAssets = new URL(
  '../../../../client/product/src/assets/',
  import.meta.url,
);
const defaultOutput = fileURLToPath(
  new URL('../../../../../.local-blood/native3/modern/', import.meta.url),
);
const output = resolve(process.argv[2] ?? defaultOutput);
const deltaFile = `${scene}.delta.bin`;
const namesFile = `${scene}.names.tsv`;
const imageFiles = ['sample-profile.jpg', 'bg.png'] as const;
const fontFile = 'InterVariable.ttf';

function referenceCamera() {
  // A/B reference canvas in logical points. The perf rig centers the grab
  // point on this canvas before each pan. macOS E2E defaults to 2x backing.
  const width = 1440;
  const height = 870;
  const dpr = 2;
  const anchorX = 120;
  const anchorY = 220;
  const scale = 1;
  const x = width / 2 - anchorX * scale;
  const y = height / 2 - anchorY * scale;
  const core = renderCoreCamera(x, y, scale);
  return {
    width,
    height,
    dpr,
    scale,
    x,
    y,
    tx: core.x,
    ty: core.y,
    anchorX,
    anchorY,
  };
}

async function main() {
  const [photo, background, font] = await Promise.all([
    readFile(new URL(`img/${imageFiles[0]}`, productAssets)),
    readFile(new URL(`img/${imageFiles[1]}`, productAssets)),
    readFile(new URL(`fonts/${fontFile}`, productAssets)),
  ]);
  const resources = modernBenchResourceBundle({
    photo: new Uint8Array(photo),
    background: new Uint8Array(background),
    font: new Uint8Array(font),
  });
  let nextId = 0;
  setIdGenerator(() => `modern-export-${++nextId}`);
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: `native-export-${scene}`,
    workspaceName: scene,
    backend: 'yjs',
  });
  const assets = new AssetRegistry();
  const fontIds = new WireFontIds();
  try {
    await populateModernBench(doc, scene, resources);
    const page = doc.getPages()[0];
    if (!page) throw new Error('Modern benchmark has no page');
    const graph = page.sceneGraph;
    const nodes = graph.getAllNodes();
    if (nodes.size !== MODERN_BENCH_SCENES[scene].nodes) {
      throw new Error(`Unexpected authored node count: ${nodes.size}`);
    }
    for (const { id, bytes } of resources.images) assets.register(id, bytes);

    const serializer = new DeltaSerializerV2(
      graph,
      new LocalScene(graph),
      { pageId: page.id, components: doc.componentIndex },
      undefined,
      assets,
      undefined,
      undefined,
      fontIds,
    );
    try {
      const delta = serializer.serializeBulk();
      const records = new DataView(delta).getUint32(HEADER_OFFSETS.count, true);
      if (records !== nodes.size) {
        throw new Error(`Unexpected wire record count: ${records}`);
      }
      const names = [...nodes.values()].map(({ id, name }) => {
        const wireId = serializer.internedId(id);
        if (wireId === undefined || /[\t\r\n]/.test(name)) {
          throw new Error(`Cannot map layer ${id} to a wire name`);
        }
        return { id: wireId, name };
      });
      names.sort((a, b) => a.id - b.id);
      const images = resources.images.map(({ id: src }, index) => {
        const file = imageFiles[index];
        if (!file || !serializer.referencesAsset(src)) {
          throw new Error(`Unexpected benchmark image: ${src}`);
        }
        return { id: serializer.resolveAssetId(src), src, file };
      });
      if (
        !(await serializer.awaitReferencedAssets(async (src) =>
          assets.has(src),
        ))
      ) {
        throw new Error('The bulk names an image without bytes');
      }
      const fonts = resources.fonts.map(({ family, weight, italic }) => {
        const familyId = fontIds
          .readFontIds()
          .get(fontTupleKey(family, weight, italic));
        if (familyId === undefined)
          throw new Error(`Unreferenced benchmark font: ${family}`);
        return {
          familyId,
          faceId: familyId,
          family,
          weight,
          style: Number(italic),
          flags: 0,
          file: fontFile,
        };
      });
      if (fonts.length !== fontIds.readFontIds().size) {
        throw new Error(
          `Missing bytes for wire fonts: ${[...fontIds.readFontIds().keys()].join(', ')}`,
        );
      }

      const pageBackground = page.canvasBackground;
      const manifest = {
        scene,
        generatorVersion: MODERN_BENCH_VERSION,
        wireVersion: DELTA_V2_VERSION,
        delta: deltaFile,
        names: namesFile,
        records,
        roots: graph.getRootIds().length,
        images,
        fonts,
        background: {
          color: cssToRgb24(
            pageBackground?.color ??
              resolveWorkSurfaceColor(DEFAULT_PAGE_CANVAS_COLOR, 'light'),
          ),
          dotColor: 0xd3d3d3, // Product :root --canvas-dot.
          pattern: pageBackground?.pattern === 'dots' ? 0 : 1,
        },
        camera: referenceCamera(),
      };

      await mkdir(output, { recursive: true });
      await Promise.all([
        writeFile(join(output, deltaFile), new Uint8Array(delta)),
        writeFile(
          join(output, namesFile),
          names.map(({ id, name }) => `${id}\t${name}\n`).join(''),
        ),
        writeFile(join(output, imageFiles[0]), photo),
        writeFile(join(output, imageFiles[1]), background),
        writeFile(join(output, fontFile), font),
      ]);
      await writeFile(
        join(output, `${scene}.manifest.json`),
        `${JSON.stringify(manifest, null, 2)}\n`,
      );
      console.log(
        `Exported ${records} nodes, ${manifest.roots} roots, ${delta.byteLength} delta bytes to ${output}`,
      );
    } finally {
      serializer.dispose();
    }
  } finally {
    fontIds.dispose();
    assets.dispose();
    await doc.destroy();
  }
}

await main();
