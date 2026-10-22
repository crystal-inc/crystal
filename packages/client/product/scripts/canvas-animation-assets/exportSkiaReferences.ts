/** Development-only source oracle for the shared Skia player. No runtime dependency. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { webkit } from 'playwright';
import {
  createCanvasAnimationFixture,
  setCanvasAnimationPhase,
} from './exportCanvasAnimations';
import { encodeAnimationClip } from '../../../../renderer/src/render-core/animations/encodeAnimationClip';
import type { CanvasAnimationCatalog } from '../../../../renderer/src/render-core/animations/types';

const source = new URL('../../src/features/agent/ui/', import.meta.url);
const output = new URL(
  '../../../../render-core/tests/fixtures/animations/source/',
  import.meta.url,
);
const catalog: CanvasAnimationCatalog = JSON.parse(
  await readFile(
    new URL('canvas-animation-assets/manifest.json', source),
    'utf8',
  ),
);
const input = {
  css: await readFile(new URL('AgentCanvasOverlay.css', source), 'utf8'),
  motionModule: await readFile(new URL('agentCanvasMotion.ts', source), 'utf8'),
};
await mkdir(output, { recursive: true });
for (const clip of catalog.clips) {
  await writeFile(
    new URL(`${clip.id}.bin`, output),
    encodeAnimationClip(clip, (id) => {
      const index = catalog.images.findIndex((image) => image.id === id);
      if (index < 0) throw new Error(`Unknown image ${id}`);
      return { ...catalog.images[index], assetId: index + 1 };
    }),
  );
}
const browser = await webkit.launch();
const cases: {
  name: string;
  clip: string;
  dpr: number;
  zoom: number;
  elapsed: number;
  tints: number[];
  screen: boolean;
}[] = [];
try {
  for (const dpr of [1, 1.25, 2, 3]) {
    const page = await browser.newPage({
      viewport: { width: 256, height: 256 },
      deviceScaleFactor: dpr,
    });
    for (const zoom of [1, 1.25])
      for (const clip of catalog.clips) {
        await createCanvasAnimationFixture(page, input);
        const tints = [
          zoom === 1 ? 0x2563ebff : 0x94b7ffff,
          0xdceccfff,
          0xf3f7ffff,
        ];
        // Use source sample instants, not an invented approximation of its timing.
        const elapsed =
          (Math.round((clip.durationMs * 0.375 * catalog.sampleRateHz) / 1000) *
            1000) /
          catalog.sampleRateHz;
        await page.evaluate(
          ({ id, zoom, tints }) => {
            const root = document.querySelector(
              '.agent-canvas-overlay',
            ) as HTMLElement;
            for (const [index, variable] of [
              '--selection',
              '--agent-look-light',
              '--agent-review-light',
            ].entries())
              root.style.setProperty(
                variable,
                `#${tints[index].toString(16).padStart(8, '0')}`,
              );
            document.body.style.background = '#ffffff';
            const loader = document.querySelector(
              '.agent-canvas-loader',
            ) as HTMLElement;
            loader.style.display = id === 'loader' ? 'grid' : 'none';
            loader.style.transform = `translate(${50 * zoom}px, ${40 * zoom}px)`;
            const quad = [
              [50, 40],
              [200, 70],
              [170, 200],
              [20, 170],
            ].map(([x, y]) => ({ x: x * zoom, y: y * zoom }));
            const points = quad.map((p) => `${p.x},${p.y}`).join(' ');
            const outline = document.querySelector(
              '.agent-canvas-working-frame',
            ) as SVGElement;
            outline.style.display = id === 'breathe' ? '' : 'none';
            outline.setAttribute('points', points);
            document.querySelector('#target')!.innerHTML =
              `<polygon points="${points}"/>`;
            if (id !== 'loader' && id !== 'breathe') {
              const motion = Reflect.get(window, 'createSourceMotion')(
                document.querySelector('defs'),
                'target',
                id,
              );
              motion.paint(quad);
              document.querySelector('svg')!.append(motion.element);
            }
          },
          { id: clip.id, zoom, tints },
        );
        await setCanvasAnimationPhase(page, elapsed);
        const name = `${clip.id}-${dpr}-${zoom}`;
        await page.screenshot({
          path: fileURLToPath(new URL(`${name}.png`, output)),
          animations: 'allow',
        });
        cases.push({
          name,
          clip: clip.id,
          dpr,
          zoom,
          elapsed,
          tints,
          screen: clip.space === 'screen',
        });
      }
    await page.close();
  }
} finally {
  await browser.close();
}
await writeFile(
  new URL('cases.json', output),
  JSON.stringify(
    {
      sourceFingerprint: catalog.sourceFingerprint,
      sourceFiles: [
        'AgentCanvasOverlay.css',
        'agentCanvasMotion.ts',
        'agentWorkIndicatorTiming.ts',
      ],
      browser: 'Playwright 1.60.0 pinned WebKit',
      viewportCssPixels: [256, 256],
      worldQuad: [50, 40, 200, 70, 170, 200, 20, 170],
      screenPlacement: {
        worldAnchor: [50, 40],
        offsetCssPx: [0, 0],
        sizeCssPx: [8, 8],
        rotation: 0,
      },
      images: catalog.images.map((image, index) => ({
        assetId: index + 1,
        src: image.src,
      })),
      cases,
    },
    null,
    2,
  ) + '\n',
);
console.log(`Captured ${cases.length} source cases`);
