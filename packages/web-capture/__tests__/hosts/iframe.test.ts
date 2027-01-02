import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { WebImportLayerNode } from '@repo/api-contracts';
import type { Page } from 'playwright';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CaptureResult } from '../../src';
import { closeBrowser, newPage } from '../_chromium';
import { closeWebKit, newWebKitPage } from '../_webkit';

type Captured = CaptureResult & { title: string; framesLeft: number };

let bundle = '';
let server: Server;
/** Every path the app's own origin was asked for. */
const asked: string[] = [];

beforeAll(async () => {
  const built = (await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(
          new URL('../fixtures/htmlCaptureFrame.entry.ts', import.meta.url),
        ),
        formats: ['iife'],
        name: 'fixture',
      },
    },
  })) as Rolldown.RolldownOutput[];
  bundle = built[0]!.output[0].code;
  server = createServer((request, response) => {
    asked.push(request.url ?? '');
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><title>app</title><body></body>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterAll(async () => {
  await closeBrowser();
  await closeWebKit();
  server.close();
});

function all(node: WebImportLayerNode): WebImportLayerNode[] {
  return node.kind === 'frame' ? [node, ...node.children.flatMap(all)] : [node];
}
const named = (result: Captured, name: string) =>
  all(result.layerTree.root).find((node) => node.name === name);

describe.each([
  ['chromium', newPage],
  ['webkit', newWebKitPage],
] as const)('the HTML capture frame in %s', (_engine, open) => {
  let page: Page;
  beforeAll(async () => {
    // Narrower than the capture: the frame keeps its own width.
    page = await open({ width: 900, height: 700 });
    await page.goto(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/app/`,
    );
    await page.addScriptTag({ content: bundle });
  });
  const capture = (html: string, selector?: string): Promise<Captured> =>
    page.evaluate(
      ([html, selector]) =>
        (
          globalThis as unknown as {
            captureHtml(html: string, selector?: string): Promise<Captured>;
          }
        ).captureHtml(html!, selector),
      [html, selector] as const,
    );

  it('captures styled HTML as editable layers at the capture width', async () => {
    const result = await capture(`<!doctype html>
      <style>body{margin:0}.row{display:flex;gap:16px;padding:24px}</style>
      <div class="row" id="row"><p style="margin:0">Hello</p><svg id="icon" width="24" height="24"><path d="M4 12h16" stroke="#111"/></svg></div>`);
    expect(result.layerTree.root.rect.width).toBe(1440);
    expect(named(result, 'row')).toMatchObject({
      kind: 'frame',
      layout: { display: 'flex', gap: 16 },
    });
    expect(named(result, 'Hello')?.kind).toBe('text');
    expect(named(result, 'icon')?.kind).toBe('svg');
    expect(result.framesLeft).toBe(0);
  });

  it("fills the page with the body's background, below a short body too", async () => {
    const result = await capture(
      '<body style="margin:0;background:#00f"><p>short</p>',
    );
    expect(result.layerTree.root.rect.height).toBe(900);
    expect(result.layerTree.root.fills).toMatchObject([
      { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
    ]);
  });

  it('keeps the paints and lines a photograph would otherwise stand in for', async () => {
    const result = await capture(`<body style="margin:0">
      <div id="linear" style="width:90px;height:90px;background:linear-gradient(in oklab 90deg,#f00 0%,#00f 100%)"></div>
      <div id="conic" style="width:90px;height:90px;background:conic-gradient(from 90deg,#f00 0%,#00f 100%)"></div>
      <div id="dashed" style="width:90px;height:90px;border:2px dashed #f00;border-radius:12px"></div>
      <div id="outlined" style="width:90px;height:90px;outline:3px solid #f00"></div>
      <p style="margin:0;color:transparent;-webkit-text-stroke:2px #f00">Stroked</p>`);
    const red = { r: 1, g: 0, b: 0, a: 1 };
    const stops = [{ position: 0, color: red }, { position: 1 }];
    expect(named(result, 'linear')?.fills).toMatchObject([
      { type: 'linear-gradient', stops },
    ]);
    expect(named(result, 'conic')?.fills).toMatchObject([
      { type: 'linear-gradient', stops },
    ]);
    expect(named(result, 'dashed')).toMatchObject({
      cornerRadius: [12, 12, 12, 12],
      strokes: [{ color: red, weight: 2, style: 'dashed' }],
    });
    expect(named(result, 'outlined')?.strokes).toEqual([
      { color: red, weight: 3, position: 'outside' },
    ]);
    expect(named(result, 'Stroked')?.strokes).toEqual([
      { color: red, weight: 2, position: 'center' },
    ]);
  });

  it('captures one element on its own', async () => {
    const result = await capture(
      '<body style="margin:0"><div id="art" style="width:400px;height:300px;background:#f00"></div>',
      '#art',
    );
    expect(result.layerTree.root.rect).toMatchObject({
      width: 400,
      height: 300,
    });
  });

  it('runs nothing of the document and ignores its redirects and policies', async () => {
    const result = await capture(`<title>safe</title>
      <meta http-equiv="refresh" content="0;url=https://example.invalid/">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'">
      <script>document.title='script'</script>
      <img src="data:," onerror="document.title='handler'" style="display:none">
      <svg onload="document.title='svg'" width="1" height="1"></svg>
      <p id="kept" style="background:#0f0">still here</p>`);
    expect(result.title).toBe('safe');
    expect(named(result, 'kept')?.fills).toHaveLength(1);
  });

  it.each([
    [
      'a noscript',
      `<noscript><!--</noscript><meta http-equiv="refresh" content="0;url=data:text/html,gone"><!--x--></noscript>`,
    ],
    [
      'a shadow root',
      `<div><template shadowrootmode="open"><meta http-equiv="refresh" content="0;url=data:text/html,gone"><iframe src="https://example.invalid/"></iframe></template></div>`,
    ],
  ])('finds a redirect hidden in %s', async (_name, hidden) => {
    const result = await capture(
      `<title>safe</title>${hidden}<p id="kept" style="background:#0f0">still here</p>`,
    );
    expect(result.title).toBe('safe');
    expect(named(result, 'kept')?.fills).toHaveLength(1);
  });

  it('captures a form that has a field named "id"', async () => {
    const result = await capture(
      '<form id="order" style="background:#0f0"><input name="id"><input name="name"><p>Order</p></form>',
    );
    expect(named(result, 'order')?.kind).toBe('frame');
    expect(named(result, 'Order')?.kind).toBe('text');
  });

  it.each([
    ['a translucent body', 'rgba(255,0,0,.5)'],
    ['a transparent body of a colour', 'rgba(255,0,0,0)'],
  ])('stands %s on white', async (_name, color) => {
    const result = await capture(
      `<body style="margin:0;background:${color}"><p>x</p>`,
    );
    expect(result.layerTree.root.fills).toMatchObject([
      { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
    ]);
  });

  /** A 20 × 10 picture, as a raster, as an SVG with lengths and as one with proportions alone. */
  const svg = (attributes: string) =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><path d="M0 0h20v10H0z"/></svg>`)}`;
  const PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABQAAAAKCAIAAAA7N+mxAAAAFUlEQVR4nGP4z8BANiJf56jmEaMZADFExzl02osRAAAAAElFTkSuQmCC';
  const SIZED = svg('width="20" height="10"');
  const RATIO = svg('viewBox="0 0 20 10"');
  const box = (style: string) =>
    `<body style="margin:0"><div id="box" style="width:200px;height:100px;${style}"></div>`;
  it.each([
    [
      'its own size, in a corner',
      PNG,
      'no-repeat 100% 0',
      { x: 180, y: 0, width: 20, height: 10 },
    ],
    [
      'an SVG of its own size, in the middle',
      SIZED,
      'no-repeat center',
      { x: 90, y: 45, width: 20, height: 10 },
    ],
    [
      'one length, from the proportions',
      RATIO,
      'no-repeat 10px center/40px',
      { x: 10, y: 40, width: 40, height: 20 },
    ],
    [
      'a share of the box',
      PNG,
      'no-repeat 0 100%/50% auto',
      { x: 0, y: 50, width: 100, height: 50 },
    ],
    [
      'inside a border',
      PNG,
      'no-repeat 0 0;border:5px solid red;box-sizing:border-box',
      { x: 5, y: 5, width: 20, height: 10 },
    ],
  ])('places a small background: %s', async (_name, url, rest, rect) => {
    const result = await capture(box(`background:url('${url}') ${rest}`));
    const node = named(result, 'box');
    expect(node?.fills).toEqual([]);
    expect(node?.kind === 'frame' && node.children).toMatchObject([
      { kind: 'image', rect },
    ]);
  });

  it('leaves out a repeated background instead of stretching one tile', async () => {
    const result = await capture(box(`background:#0f0 url('${PNG}')`));
    expect(named(result, 'box')?.fills).toMatchObject([{ type: 'solid' }]);
    expect(result.warnings.map(({ code }) => code)).toContain(
      'STYLE_UNSUPPORTED',
    );
  });

  it('stretches a background asked to fill its box', async () => {
    const result = await capture(box(`background:url('${PNG}') 0 0/100% 100%`));
    expect(named(result, 'box')?.fills).toMatchObject([
      { type: 'image', scaleMode: 'crop', cropTransform: [1, 0, 0, 0, 1, 0] },
    ]);
  });

  it('gives a long page the whole width and tells no server where it is shown', async () => {
    const { policies, scrollbar } = await page.evaluate(() =>
      (
        globalThis as unknown as {
          probePage(html: string): Promise<{
            policies: string[];
            scrollbar: string;
          }>;
        }
      ).probePage(
        '<meta name="referrer" content="unsafe-url"><body><img referrerpolicy="unsafe-url" src="data:,"><div style="height:5000px"></div>',
      ),
    );
    expect(policies).toEqual(['no-referrer', '']);
    expect(scrollbar).toBe('none');
  });

  it('keeps the frame out of the app and rejects what a closed frame owes', async () => {
    const { reach, pending } = await page.evaluate(() =>
      (
        globalThis as unknown as {
          probeIsolation(): Promise<{
            reach: { parent: boolean; storage: boolean; base: string };
            pending: string;
          }>;
        }
      ).probeIsolation(),
    );
    expect(reach).toEqual({
      parent: true,
      storage: true,
      base: 'https://imported-file.invalid/',
    });
    expect(pending).toBe('CaptureFailedError');
  });

  it('never asks the app for a relative image, and reports it missing', async () => {
    asked.length = 0;
    const result = await capture(
      '<!-- <base href="/"> --><base href="/app/"><img src="img/hero.png" id="hero" style="display:block;width:40px;height:40px">',
    );
    expect(asked.filter((path) => path.includes('hero'))).toEqual([]);
    expect(named(result, 'hero')?.kind).toBe('image');
    expect(result.warnings.map((warning) => warning.message)).toContainEqual(
      expect.stringContaining('Image asset unavailable'),
    );
  });

  it('drops an effect it cannot draw, never the layers under it', async () => {
    const result = await capture(`
      <div id="masked" style="clip-path:circle(40%);filter:grayscale(1);background:#00f"><p>inside</p></div>
      <div id="conic" style="height:50px;background:conic-gradient(red,blue),#0a0">over</div>
      <h1 id="gradient" style="background:linear-gradient(90deg,rgb(255,0,0),rgb(0,0,255));-webkit-background-clip:text;background-clip:text;color:transparent">Shiny</h1>
      <select id="choice"><option>One</option></select>`);
    expect(named(result, 'masked')).toMatchObject({
      kind: 'frame',
      fills: [{ type: 'solid', color: { b: 1 } }],
    });
    expect(named(result, 'inside')?.kind).toBe('text');
    expect(named(result, 'conic')?.fills).toMatchObject([
      { type: 'solid' },
      { type: 'linear-gradient' },
    ]);
    expect(named(result, 'over')?.kind).toBe('text');
    expect(named(result, 'gradient')?.fills).toEqual([]);
    expect(named(result, 'Shiny')).toMatchObject({
      kind: 'text',
      text: { color: { r: 1, g: 0, b: 0, a: 1 } },
    });
    expect(named(result, 'choice')?.kind).toBe('frame');
    expect(
      result.warnings.filter((w) => w.code === 'STYLE_UNSUPPORTED').length,
    ).toBeGreaterThanOrEqual(4);
  });

  it('keeps the blurs and shadows of a filter list as effects', async () => {
    const result = await capture(
      '<div id="soft" style="width:9px;height:9px;background:red;filter:brightness(2) drop-shadow(rgb(0,0,0) 0 6px 5px) blur(2px)"></div>',
    );
    expect(named(result, 'soft')?.effects).toMatchObject([
      { type: 'drop-shadow', offset: { x: 0, y: 6 }, blur: 10 },
      { type: 'layer-blur', blur: 2 },
    ]);
  });

  it('draws a complex SVG from its own markup', async () => {
    const result = await capture(
      '<svg id="complex" width="40" height="40"><defs><mask id="m"><circle cx="20" cy="20" r="10" fill="#fff"/></mask></defs><rect width="40" height="40" fill="#f00" mask="url(#m)"/></svg>',
    );
    const node = named(result, 'complex');
    expect(node?.kind).toBe('image');
    const asset = result.layerTree.assets.find(
      ({ id }) => node?.kind === 'image' && id === node.assetId,
    );
    expect(asset?.dataUrl).toMatch(/^data:image\/png/);
  });
});
