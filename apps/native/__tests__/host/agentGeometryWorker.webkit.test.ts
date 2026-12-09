import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { webkit, type Browser } from 'playwright';
import { build, preview, type PreviewServer } from 'vite';
import { expect, it, vi } from 'vitest';
import type * as GeometryHost from '../../src/host/agent-geometry/nativeAgentGeometry';

const APP = resolve(__dirname, '../..');

it('resolves WASM assets when the production geometry worker starts in WebKit', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'native-agent-geometry-'));
  let browser: Browser | undefined;
  let server: PreviewServer | undefined;
  try {
    vi.stubEnv('NODE_ENV', 'production');
    await build({
      root: APP,
      configFile: resolve(APP, 'vite.config.ts'),
      logLevel: 'silent',
      build: {
        outDir,
        rollupOptions: {
          input: resolve(APP, 'src/host/agent-geometry/nativeAgentGeometry.ts'),
          preserveEntrySignatures: 'strict',
          output: { entryFileNames: 'entry.js' },
        },
      },
    });
    server = await preview({
      configFile: false,
      build: { outDir },
      preview: { host: '127.0.0.1', port: 0 },
      logLevel: 'silent',
    });
    browser = await webkit.launch();
    const page = await browser.newPage();
    await page.route('**/geometry.html', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><script type="module">
          import { createNativeAgentGeometry } from '/entry.js';
          window.measure = createNativeAgentGeometry();
        </script>`,
      }),
    );
    const origin = server.resolvedUrls!.local[0]!;
    await page.goto(new URL('geometry.html', origin).href);
    await page.waitForFunction(() => 'measure' in window);
    let workers = 0;
    page.on('worker', () => workers++);
    const boxes = await page.evaluate(async () => {
      const { measure } = window as Window & {
        measure?: ReturnType<typeof GeometryHost.createNativeAgentGeometry>;
      };
      if (!measure) throw new Error('Geometry client did not load');
      const unexpectedText = (): never => {
        throw new Error('Unexpected text measurement for a rectangle');
      };
      const boxes = [];
      // A domain error must leave the same warm worker answering the next request.
      const rects = Array.from(
        { length: 2001 },
        (_, i) => `<Rect id="r${i}" w={1} h={1}/>`,
      ).join('');
      const tooLarge = await measure(
        {
          op: 'geometry',
          documentId: 'bundle',
          rootIds: ['big'],
          crystal: `<Crystal><Page id="p" name="Page"><Frame id="big">${rects}</Frame></Page></Crystal>`,
        },
        { internFont: unexpectedText, measureText: unexpectedText },
        unexpectedText,
        AbortSignal.timeout(15_000),
      ).then(
        () => 'measured',
        (error: { code?: string }) => error.code,
      );
      boxes.push(tooLarge);
      for (const width of [24, 37]) {
        const result = await measure(
          {
            op: 'geometry',
            documentId: 'bundle',
            rootIds: ['rect'],
            crystal: `<Crystal><Page id="p" name="Page"><Rect id="rect" name="Rectangle" x={0} y={0} w={${width}} h={19}/></Page></Crystal>`,
          },
          { internFont: unexpectedText, measureText: unexpectedText },
          unexpectedText,
          AbortSignal.timeout(15_000),
        );
        boxes.push(result?.boxes);
      }
      return boxes;
    });
    expect(boxes).toMatchObject([
      'too-large',
      [['rect', { x: 0, y: 0, width: 24, height: 19 }]],
      [['rect', { x: 0, y: 0, width: 37, height: 19 }]],
    ]);
    expect(workers).toBe(1);
  } finally {
    vi.unstubAllEnvs();
    await browser?.close();
    await server?.close();
    await rm(outDir, { recursive: true, force: true });
  }
}, 120_000);
