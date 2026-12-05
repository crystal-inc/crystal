import { afterAll, afterEach, expect, it, vi } from 'vitest';
import {
  WebImportLayerTreeSchema,
  type WebImportLayerNode,
} from '@repo/api-contracts';
import { capturePage, CaptureLimitError, DEFAULT_CAPTURE_LIMITS } from '../src';
import {
  collapseScrollTracks,
  collapseScrollTracksInPage,
  restoreScrollTracksInPage,
} from '../src/pipeline/collapse-scroll-tracks';
import {
  discoverCaptureScrollRegions,
  restoreCaptureScrollRegions,
} from '../src/pipeline/scroll-regions';
import { closeBrowser, newPage, openPage } from './_chromium';
import { playwrightTestHost } from './_playwrightHost';
import type { Page } from 'playwright';

const pages: Page[] = [];
afterEach(async () => {
  await Promise.all(pages.splice(0).map((page) => page.close()));
});
afterAll(closeBrowser);
const viewport = { width: 800, height: 600, pixelRatio: 1, fullHeight: true };
function nodes(root: WebImportLayerNode): WebImportLayerNode[] {
  return [root, ...(root.kind === 'frame' ? root.children.flatMap(nodes) : [])];
}
const occurrences = (root: WebImportLayerNode, text: string) =>
  nodes(root).filter((n) => n.kind === 'text' && n.text.characters === text)
    .length;

it('keeps one canonical page and nonzero local carousel state without copying neighbors or fixed overlays', async () => {
  const page = await openPage(`<!doctype html><style>
  body{margin:0;height:1600px}header{position:fixed;top:0;z-index:10}aside{position:fixed;bottom:0}
  section{position:absolute;top:300px}.cards{display:flex;width:400px;height:120px;overflow-x:auto;scroll-snap-type:x mandatory}
  article{flex:none;width:400px;height:120px;scroll-snap-align:start}
  h2{position:absolute;top:900px}</style><header>Global navigation</header><aside>Cookie notice</aside>
  <section><button type="button" aria-label="Previous slide">Prev</button>
  <button type="button" aria-label="Go to slide 1" aria-current="false">1</button>
  <button type="button" aria-label="Go to slide 2" aria-current="true">2</button>
  <button type="button" aria-label="Go to slide 3" aria-current="false">3</button>
  <button type="button" aria-label="Next slide">Next</button>
  <div class="cards" aria-label="Customer slides"><article style="opacity:0">First card</article><article>Second card</article><article style="opacity:.7">Third card</article></div></section>
  <h2>Only one following section</h2><script>
  const cards=document.querySelector('.cards'); let current=1;
  const buttons=[...document.querySelectorAll('[aria-current]')];
  const select=index=>{current=(index+3)%3;cards.scrollTo({left:current*400,behavior:'smooth'});buttons.forEach((b,i)=>b.setAttribute('aria-current',String(i===current)));[...cards.children].forEach((card,i)=>card.style.opacity=String(i===current?1:i===current-1?0:.7));};
  buttons.forEach((b,i)=>b.onclick=()=>select(i));
  document.querySelector('[aria-label="Next slide"]').onclick=()=>select(current+1);
  document.querySelector('[aria-label="Previous slide"]').onclick=()=>select(current-1);
  cards.scrollLeft=400;</script>`);
  pages.push(page);
  const host = playwrightTestHost(page);
  const evaluate = host.evaluate;
  let restores = 0;
  host.evaluate = async <A, R>(
    fn: (arg: A) => R,
    arg: A,
  ): Promise<Awaited<R>> => {
    if (fn.toString().includes('function restoreScrollTracksInPage')) {
      restores += 1;
      throw new Error('The page stopped answering');
    }
    return evaluate(fn, arg);
  };
  const result = await capturePage(host, { viewport });
  expect(result.layerTree.root.rect.height).toBe(1600);
  expect(restores).toBe(0);
  for (const text of [
    'Global navigation',
    'Cookie notice',
    'Only one following section',
    'First card',
    'Second card',
    'Third card',
  ])
    expect(occurrences(result.layerTree.root, text), text).toBe(1);
  expect(
    nodes(result.layerTree.root).some((n) => n.name.includes(' · scroll ')),
  ).toBe(false);
  const carousel = nodes(result.layerTree.root).find(
    (n) => n.interaction?.scrollContainer,
  );
  expect(carousel?.interaction?.scrollContainer).toMatchObject({
    left: 400,
    top: 0,
    initialIndex: 1,
    loop: true,
    stops: [
      { left: 0, top: 0 },
      { left: 400, top: 0 },
      { left: 800, top: 0 },
    ],
  });
  expect(carousel?.interaction?.scrollContainer?.controls).toHaveLength(5);
  const firstCard =
    carousel?.kind === 'frame'
      ? carousel.children.find(
          (child) => occurrences(child, 'First card') === 1,
        )
      : undefined;
  expect(firstCard?.opacity).toBe(0);
  expect(
    carousel?.interaction?.scrollContainer?.selectionStyles,
  ).toContainEqual({
    sourceKey: firstCard?.interaction?.sourceKey,
    states: [
      { index: 0, opacity: 1 },
      { index: 1, opacity: 0 },
      { index: 2, opacity: 0.7 },
    ],
  });
  expect(await page.locator('.cards').evaluate((el) => el.scrollLeft)).toBe(
    400,
  );
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(
    await page.locator('[aria-current="true"]').getAttribute('aria-label'),
  ).toBe('Go to slide 2');
});

it('stores mounted sticky scenes inside one owner while preserving the source document and normal continuation', async () => {
  const page = await openPage(`<!doctype html><style>
  body{margin:0}h1{margin:0}header{position:fixed;top:0;z-index:10}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px;background:white}footer{height:600px}
  </style><header>Global navigation</header><main class="story"><div class="stage"><h1>Collapsed hero</h1></div></main><footer>Normal continuation</footer><script>
  const stage=document.querySelector('.stage');
  addEventListener('scroll',()=>{const index=scrollY===0?0:scrollY>=1800?4:Math.min(3,Math.floor(scrollY/600)+1);const text=['Collapsed hero','Scene alpha','Scene beta','Scene gamma','Outgoing card'][index];if(stage.textContent!==text)stage.innerHTML='<h1>'+text+'</h1>';});
  </script>`);
  pages.push(page);
  const host = playwrightTestHost(page);
  const evaluate = host.evaluate;
  let extracted = false,
    observedAfter = 0;
  host.evaluate = <A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>> => {
    const source = fn.toString();
    if (source.includes('function captureDomSnapshot')) extracted = true;
    else if (extracted && source.includes('function observeScene'))
      observedAfter += 1;
    return evaluate(fn, arg);
  };
  const result = await capturePage(host, { viewport });
  // The story's scroll distance is not part of the page.
  expect(result.layerTree.root.rect.height).toBe(1200);
  expect(occurrences(result.layerTree.root, 'Global navigation')).toBe(1);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
  const owner = nodes(result.layerTree.root).find(
    (n) => n.interaction?.scrollScene,
  );
  expect(owner?.kind).toBe('frame');
  expect(owner?.interaction?.scrollScene).toMatchObject({
    start: 0,
    // Taken out of the page: none of it is left to remove.
    activeEnd: 0,
    end: 2400,
    initialIndex: 0,
  });
  expect(owner?.interaction?.scrollScene?.states.length).toBeGreaterThanOrEqual(
    4,
  );
  // Only the observation scoped to the state's nested scrollers is new.
  expect(observedAfter).toBe(
    owner!.interaction!.scrollScene!.states.length - 1,
  );
  for (const text of [
    'Collapsed hero',
    'Scene alpha',
    'Scene beta',
    'Scene gamma',
    'Outgoing card',
  ])
    expect(occurrences(result.layerTree.root, text), text).toBe(1);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(await page.locator('.stage').textContent()).toBe('Collapsed hero');
});

it('reports continuous same-content scroll effects as local editable samples', async () => {
  const page = await openPage(`<!doctype html><style>
  body{margin:0}h1{margin:0}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}
  </style><main class="story"><div class="stage"><h1>Animated card</h1></div></main><footer>Normal continuation</footer><script>
  const card=document.querySelector('h1');
  addEventListener('scroll',()=>{card.style.opacity=String(1-Math.min(scrollY,1800)/2400);});
  </script>`);
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  // The story's scroll distance is not part of the page.
  expect(result.layerTree.root.rect.height).toBe(1200);
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  expect(owner?.interaction?.scrollScene?.states.length).toBeGreaterThan(2);
  expect(
    result.warnings.some((warning) =>
      /continuous.*scroll.*local.*samples/i.test(warning.message),
    ),
  ).toBe(true);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(
    await page
      .locator('h1')
      .evaluate((element) => getComputedStyle(element).opacity),
  ).toBe('1');
});

it('restores source offsets and releases local component roots when extraction fails', async () => {
  const page = await openPage(`<!doctype html><style>
  body{margin:0}.story{height:1800px}.stage{position:sticky;top:0;height:600px;width:800px}
  .cards{display:flex;width:200px;height:100px;overflow:auto}.cards>div{flex:none;width:200px}
  </style><section class="story"><div class="stage">Sticky owner</div></section>
  <div class="cards"><div>One</div><div>Two</div></div><script>document.querySelector('.cards').scrollLeft=200;</script>`);
  pages.push(page);
  const host = playwrightTestHost(page);
  const evaluate = host.evaluate;
  host.evaluate = <A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>> => {
    if (fn.toString().includes('function captureDomSnapshot'))
      return Promise.reject(new Error('intentional extraction failure'));
    return evaluate(fn, arg);
  };
  await expect(capturePage(host, { viewport })).rejects.toThrow(
    'capture failed',
  );
  expect(
    await page.evaluate(() => ({
      scroll: scrollY,
      local: document.querySelector('.cards')!.scrollLeft,
      keys: Object.keys(globalThis).filter((key) => /^__t\d+/.test(key)),
    })),
  ).toEqual({ scroll: 0, local: 200, keys: [] });
});

it('reports native scroll owners beyond the bounded observation count', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}.port{display:flex;width:200px;height:60px;overflow-x:auto}.port>div{flex:none;width:400px}</style>${Array.from({ length: 5 }, (_, index) => `<section class="port"><div>Content ${index}</div></section>`).join('')}`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(
    nodes(result.layerTree.root).filter(
      (node) => node.interaction?.scrollContainer,
    ),
  ).toHaveLength(4);
  expect(
    result.warnings.some((warning) =>
      /local scroll.*4.*5.*initial/i.test(warning.message),
    ),
  ).toBe(true);
  for (let index = 0; index < 5; index++)
    expect(occurrences(result.layerTree.root, `Content ${index}`)).toBe(1);
});

it('reserves a leave pose and reports truncated scene coverage at the existing state bound', async () => {
  const page =
    await openPage(`<!doctype html><style>body{margin:0}h1{margin:0}.story{height:16200px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}</style><main class="story"><div class="stage"><h1>Animated local content</h1></div></main><footer>Normal continuation</footer><script>
  const label=document.querySelector('h1');addEventListener('scroll',()=>{label.style.opacity=String(1-scrollY/22000);label.textContent=scrollY>15600?'Outgoing final':'Animated local content';});
  </script>`);
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  expect(owner?.interaction?.scrollScene?.states.length).toBeLessThanOrEqual(
    24,
  );
  expect(occurrences(result.layerTree.root, 'Outgoing final')).toBe(1);
  expect(
    result.warnings.some((warning) =>
      /local scene.*(bound|limit|truncat)/i.test(warning.message),
    ),
  ).toBe(true);
  expect(result.layerTree.root.rect.height).toBe(1200);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

it('keeps scene controls inside the transport contract and reports omitted bindings', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{height:7200px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}</style><main class="story"><div class="stage"><h1>Scene 0</h1><button aria-label="Previous">Prev</button><nav>${Array.from({ length: 11 }, (_, index) => `<button aria-current="${index === 0}">${index}</button>`).join('')}</nav><button aria-label="Next">Next</button></div></main><footer>Normal continuation</footer><script>const heading=document.querySelector('h1'),buttons=[...document.querySelectorAll('nav button')];addEventListener('scroll',()=>{const index=Math.min(10,Math.floor(scrollY/600));heading.textContent='Scene '+index;buttons.forEach((button,at)=>button.setAttribute('aria-current',String(at===index)));});</script>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(WebImportLayerTreeSchema.safeParse(result.layerTree).success).toBe(
    true,
  );
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  expect(owner?.interaction?.scrollScene?.controls.length).toBe(128);
  expect(
    result.warnings.some((warning) =>
      /scene controls.*transport limit/i.test(warning.message),
    ),
  ).toBe(true);
});

it('keeps nested native scroll facts in every local scene and remaps its controls', async () => {
  const page =
    await openPage(`<!doctype html><style>body{margin:0}h1{margin:0}.story{height:1800px}.stage{position:sticky;top:0;height:600px;width:800px}.port{display:flex;width:400px;height:100px;overflow:auto}.port>article{flex:none;width:400px}footer{height:600px}</style><main class="story"><div class="stage"><h1>Scene 0</h1><section><button aria-label="Previous slide">Prev</button><button aria-current="false">First</button><button aria-current="true">Second</button><button aria-label="Next slide">Next</button><div class="port"><article>First card</article><article>Second card</article></div></section></div></main><footer>Normal continuation</footer><script>
  const heading=document.querySelector('h1'),port=document.querySelector('.port'),dots=[...document.querySelectorAll('[aria-current]')];let current=1;const select=index=>{current=(index+2)%2;port.scrollLeft=current*400;dots.forEach((dot,at)=>dot.setAttribute('aria-current',String(at===current)));};dots.forEach((dot,index)=>dot.onclick=()=>select(index));document.querySelector('[aria-label="Next slide"]').onclick=()=>select(current+1);document.querySelector('[aria-label="Previous slide"]').onclick=()=>select(current-1);port.scrollLeft=400;addEventListener('scroll',()=>heading.textContent='Scene '+Math.floor(scrollY/600));
  </script>`);
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  expect(owner?.kind).toBe('frame');
  const variants = owner?.kind === 'frame' ? owner.children : [];
  expect(variants.length).toBeGreaterThan(2);
  expect(owner?.interaction?.scrollScene?.controls).toEqual([]);
  for (const variant of variants) {
    const local = nodes(variant).find(
      (node) => node.interaction?.scrollContainer,
    );
    expect(local?.interaction?.scrollContainer?.left, variant.name).toBe(400);
    expect(
      local?.interaction?.scrollContainer?.controls,
      variant.name,
    ).toHaveLength(4);
    const keys = new Set(
      nodes(variant).map((node) => node.interaction?.sourceKey),
    );
    for (const control of local!.interaction!.scrollContainer!.controls)
      expect(keys.has(control.sourceKey)).toBe(true);
  }
});

it('retains already captured local scenes when a later extraction reaches the aggregate budget', async () => {
  const page =
    await openPage(`<!doctype html><style>body{margin:0}h1{margin:0}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}</style><main class="story"><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation</footer><script>
  const heading=document.querySelector('h1');addEventListener('scroll',()=>heading.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));
  </script>`);
  pages.push(page);
  const host = playwrightTestHost(page);
  const evaluate = host.evaluate;
  let extractions = 0;
  host.evaluate = <A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>> => {
    if (
      fn.toString().includes('function captureDomSnapshot') &&
      ++extractions === 3
    )
      return Promise.reject(
        new CaptureLimitError('intentional local extraction budget'),
      );
    return evaluate(fn, arg);
  };
  const result = await capturePage(host, { viewport });
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  expect(owner?.interaction?.scrollScene?.states).toHaveLength(2);
  expect(occurrences(result.layerTree.root, 'Initial view')).toBe(1);
  expect(occurrences(result.layerTree.root, 'Scene 0')).toBe(1);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
  expect(
    result.warnings.some(
      (warning) => warning.code === 'CAPTURE_LIMIT_EXCEEDED',
    ),
  ).toBe(true);
  // The story's scroll distance is not part of the page.
  expect(result.layerTree.root.rect.height).toBe(1200);
  expect(WebImportLayerTreeSchema.safeParse(result.layerTree).success).toBe(
    true,
  );
  expect(
    await page.evaluate(() => ({
      y: scrollY,
      keys: Object.keys(globalThis).filter((key) => /^__t\d+/.test(key)),
    })),
  ).toEqual({ y: 0, keys: [] });
});

it('gives a collapsed story its distance back when its states cannot be kept', async () => {
  const page = await openPage(storyAfter(0));
  pages.push(page);
  const host = playwrightTestHost(page);
  const evaluate = host.evaluate;
  let extractions = 0;
  host.evaluate = <A, R>(fn: (arg: A) => R, arg: A): Promise<Awaited<R>> => {
    // The story's first state extraction meets the budget.
    if (
      fn.toString().includes('function captureDomSnapshot') &&
      ++extractions === 2
    )
      return Promise.reject(new CaptureLimitError('intentional state budget'));
    return evaluate(fn, arg);
  };
  const result = await capturePage(host, { viewport });
  // The page is not captured again: the budget would be spent the same way.
  expect(extractions).toBe(2);
  expect(result.layerTree.root.rect.height).toBe(3000);
  const top = (node: WebImportLayerNode, text: string): number | undefined => {
    if (node.kind === 'text' && node.text.characters === text) return 0;
    for (const child of node.kind === 'frame' ? node.children : []) {
      const y = top(child, text);
      if (y !== undefined) return child.rect.y + y;
    }
    return undefined;
  };
  expect(top(result.layerTree.root, 'Normal continuation')).toBe(2400);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
  expect(
    nodes(result.layerTree.root).some((node) => node.interaction?.scrollScene),
  ).toBe(false);
  expect(
    result.warnings.some(
      (warning) => warning.code === 'CAPTURE_LIMIT_EXCEEDED',
    ),
  ).toBe(true);
  expect(
    await page.evaluate(() => ({
      y: scrollY,
      style: document.querySelector('.story')!.getAttribute('style') ?? '',
    })),
  ).toEqual({ y: 0, style: '' });
});

it('retains a negative sticky inset as valid local scene metadata', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{height:1800px}.stage{position:sticky;top:-10px;height:600px;width:800px}footer{height:600px}</style><main class="story"><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation</footer><script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));</script>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  expect(owner?.interaction?.scrollScene).toMatchObject({
    start: 10,
    top: -10,
    activeEnd: 10,
    end: 1800,
  });
  expect(WebImportLayerTreeSchema.safeParse(result.layerTree).success).toBe(
    true,
  );
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
  expect(result.layerTree.root.rect.height).toBe(1200);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

it('keeps overlapping sticky stories valid when the following section starts before sticky release', async () => {
  const page = await openPage(`<!doctype html><style>
  body{margin:0}h1{margin:0}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:1200px;margin-top:-800px}
  </style><main class="story"><div class="stage"><h1>Sticky content</h1></div></main><footer>Normal continuation</footer><script>
  addEventListener('scroll',()=>document.querySelector('h1').textContent=scrollY===0?'Sticky content':'Changed content');
  </script>`);
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(WebImportLayerTreeSchema.safeParse(result.layerTree).success).toBe(
    true,
  );
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
  expect(
    nodes(result.layerTree.root).some((node) => node.interaction?.scrollScene),
  ).toBe(false);
});

function storyLayout(page: Page) {
  return page.evaluate(() => {
    const track = document.querySelector('.story')!;
    const stage = document.querySelector('.stage')!.getBoundingClientRect();
    return {
      trackHeight: track.getBoundingClientRect().height,
      footerTop: document.querySelector('footer')!.getBoundingClientRect().top,
      stageSize: [stage.width, stage.height],
      inlineStyle: track.getAttribute('style') ?? '',
      scrollY,
    };
  });
}

async function expectStoryCollapse(
  page: Page,
  name: string,
  start: number,
  collapses: boolean,
) {
  const host = playwrightTestHost(page);
  const stateKey = host.newStateKey();
  const original = await storyLayout(page);
  expect(original, name).toEqual({
    trackHeight: 1800,
    footerTop: 1800,
    stageSize: [800, 600],
    inlineStyle: '',
    scrollY: 0,
  });
  const travel = 1200 - start;
  try {
    const regions = await discoverCaptureScrollRegions(
      host,
      stateKey,
      DEFAULT_CAPTURE_LIMITS.maxLayerNodes,
    );
    const ranges =
      regions.find((region) => region.document)?.pinnedRanges ?? [];
    expect(ranges, name).toHaveLength(1);
    const range = ranges[0]!;
    expect(range, name).toMatchObject({
      start,
      activeEnd: 1200,
      end: 1800,
      rootKey: expect.any(String),
      ownerSourceKey: expect.any(Number),
    });
    expect(
      await page.evaluate(
        (key) =>
          (globalThis as unknown as Record<string, unknown>)[key] ===
          document.querySelector('.stage'),
        range.rootKey!,
      ),
      name,
    ).toBe(true);

    const started = vi.fn();
    const result = await collapseScrollTracks(host, stateKey, ranges, started);
    expect(started, name).toHaveBeenCalledOnce();
    const after = await storyLayout(page);

    if (collapses) {
      expect(result, name).toEqual({
        removed: new Map([[range.ownerSourceKey!, travel]]),
        total: travel,
        height: 2400 - travel,
      });
      expect(after, name).toMatchObject({
        trackHeight: 1800 - travel,
        footerTop: 1800 - travel,
        stageSize: original.stageSize,
        scrollY: 0,
      });
    } else {
      expect(result, name).toEqual({ removed: new Map(), total: 0, height: 0 });
      expect(after, name).toEqual(original);
    }
  } finally {
    try {
      await host.evaluate(restoreScrollTracksInPage, stateKey);
    } finally {
      await restoreCaptureScrollRegions(host, stateKey);
    }
  }
  expect(await storyLayout(page), name).toEqual(original);
  expect(
    await page.evaluate(
      (key) =>
        Object.keys(globalThis).filter(
          (entry) => entry === key || entry.startsWith(key + '_'),
        ),
      stateKey,
    ),
    name,
  ).toEqual([]);
}

const collapsibleTrackHtml = (css: string) =>
  `<!doctype html><style>body{margin:0}h1{margin:0}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}${css}</style><main class="story"><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation</footer><script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));</script>`;

it('takes a slightly zoomed story track out of the captured page', async () => {
  const page = await openPage(
    collapsibleTrackHtml('.story{height:1800px;zoom:1.001}'),
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  const scene = owner?.interaction?.scrollScene;
  expect(scene && scene.activeEnd - scene.start).toBe(0);
  expect(scene?.states.length).toBeGreaterThanOrEqual(2);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
  // The story keeps its own height (and padding); only its distance goes.
  expect(result.layerTree.root.rect.height).toBeLessThanOrEqual(1300);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  // The source page gets its own styles back.
  expect(
    await page.evaluate(
      () => document.querySelector('.story')!.getAttribute('style') ?? '',
    ),
  ).toBe('');
});

it('collapses empty, padded and solid-color bands in the browser', async () => {
  const page = await newPage();
  pages.push(page);
  const rows = [
    {
      name: 'empty pseudo-element',
      css: ".story::after{content:'';display:block;height:1200px}",
      start: 0,
    },
    {
      name: 'padded content-box height',
      css: '.story{box-sizing:content-box;height:1700px;padding:50px 0}',
      start: 50,
    },
    {
      name: 'plain-coloured track',
      css: '.story{height:1800px;background:#111}',
      start: 0,
    },
  ];
  for (const [index, { name, css, start }] of rows.entries()) {
    if (index > 0) await page.goto('about:blank');
    await page.setContent(collapsibleTrackHtml(css));
    await expectStoryCollapse(page, name, start, true);
  }
});

it('keeps the distance where content scrolls past the story', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1,p{margin:0}.story{height:1800px;position:relative}.stage{position:sticky;top:0;height:600px;width:800px}.over{position:absolute;top:1000px}footer{height:600px}</style><main class="story"><div class="stage"><h1>Initial view</h1></div><p class="over">Scrolls over the story</p></main><footer>Normal continuation</footer><script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));</script>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(result.layerTree.root.rect.height).toBe(2400);
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  const scene = owner?.interaction?.scrollScene;
  expect(scene && scene.activeEnd - scene.start).toBe(1200);
});

const paintedTrackHtml = (css: string, html: string) =>
  `<!doctype html><style>body{margin:0}h1,p{margin:0}.story{height:1800px;position:relative}.stage{position:sticky;top:0;height:600px;width:800px}.over{position:absolute;top:1000px}footer{height:600px}${css}</style><main class="story"><div class="stage"><h1>Initial view</h1></div>${html}</main><footer>Normal continuation</footer><script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));</script>`;

it('keeps the captured story distance where an iframe paints in it', async () => {
  const page = await openPage(
    paintedTrackHtml(
      '.over{border:0}',
      '<iframe class="over" srcdoc="<p>Frame</p>"></iframe>',
    ),
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(result.layerTree.root.rect.height).toBe(2400);
  const scene = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  )?.interaction?.scrollScene;
  expect(scene && scene.activeEnd - scene.start).toBe(1200);
});

it('preserves painted story bands in the browser', async () => {
  const page = await newPage();
  pages.push(page);
  const rows = [
    [
      'generated text',
      `.over::before{content:'Scrolls past'}`,
      `<p class="over"></p>`,
    ],
    [
      'a box shadow',
      `.over{width:100px;height:10px;box-shadow:0 0 0 4px red}`,
      `<div class="over"></div>`,
    ],
    [
      'an outline',
      `.over{width:100px;height:10px;outline:4px solid red}`,
      `<div class="over"></div>`,
    ],
    [
      'a transparent form control',
      `.over{border:0;background:transparent}`,
      `<input class="over" value="Typed">`,
    ],
    [
      'the track’s own background image',
      `.story{background-image:linear-gradient(red,blue)}`,
      '',
    ],
    ['the track’s own text', '', 'Loose words below the stage'],
    [
      'the track’s own generated box',
      `.story::after{content:'';position:absolute;top:1000px;width:100px;height:10px;background:red}`,
      '',
    ],
  ] as const;
  for (const [index, [name, css, html]] of rows.entries()) {
    if (index > 0) await page.goto('about:blank');
    await page.setContent(paintedTrackHtml(css, html));
    await expectStoryCollapse(page, name, 0, false);
  }
});

it('keeps the distance of a story left without states by the state bound', async () => {
  // Each story takes two states; the thirteenth finds the 24-state bound spent.
  const stories = Array.from(
    { length: 13 },
    (_, index) =>
      `<section class="story"><div class="stage"><h1>Story ${index}</h1></div></section>`,
  ).join('');
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{height:1200px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}</style>${stories}<footer>Normal continuation</footer>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(
    nodes(result.layerTree.root).filter(
      (node) => node.interaction?.scrollScene,
    ),
  ).toHaveLength(12);
  expect(result.layerTree.root.rect.height).toBe(12 * 600 + 1200 + 600);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
}, 60_000);

it('spends the state bound only on the states a story keeps', async () => {
  // The first story's stage is a canvas, not a frame, so it keeps no states.
  const stories = Array.from({ length: 13 }, (_, index) =>
    index === 0
      ? `<section class="story"><canvas class="stage" width="800" height="600"></canvas></section>`
      : `<section class="story"><div class="stage"><h1>Story ${index}</h1></div></section>`,
  ).join('');
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{height:1200px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}</style>${stories}<footer>Normal continuation</footer>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  const scenes = nodes(result.layerTree.root).filter(
    (node) => node.interaction?.scrollScene,
  );
  expect(scenes).toHaveLength(12);
  expect(
    nodes(scenes.at(-1)!).some(
      (node) => node.kind === 'text' && node.text.characters === 'Story 12',
    ),
  ).toBe(true);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
}, 60_000);

it('gives the states a dropped story was planned with to the stories after it', async () => {
  // The canvas stage is planned with 21 states but captured as an image, so it keeps none.
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.first{height:12600px}.second{height:5400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}</style><section class="first"><canvas class="stage" width="800" height="600"></canvas></section><section class="second"><div class="stage"><h1>Second 0</h1></div></section><footer>Normal continuation</footer><script>const canvas=document.querySelector('canvas'),label=document.querySelector('h1');addEventListener('scroll',()=>{canvas.style.backgroundColor='rgb('+Math.floor(scrollY/600)+',0,0)';label.textContent='Second '+Math.max(0,Math.floor((scrollY-12600)/600));});</script>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  const scenes = nodes(result.layerTree.root).filter(
    (node) => node.interaction?.scrollScene,
  );
  expect(scenes).toHaveLength(1);
  expect(scenes[0]!.interaction!.scrollScene!.states.length).toBeGreaterThan(3);
  expect(
    result.warnings.some((warning) =>
      warning.message.startsWith('Local scene coverage was truncated'),
    ),
  ).toBe(false);
}, 60_000);

it('gives a story its track back when collapsing it outlives its step', async () => {
  const page = await openPage(storyAfter(0));
  pages.push(page);
  const host = playwrightTestHost(page);
  const evaluate = host.evaluate;
  host.evaluate = async <A, R>(
    fn: (arg: A) => R,
    arg: A,
  ): Promise<Awaited<R>> => {
    if ((fn as unknown) !== collapseScrollTracksInPage)
      return evaluate(fn, arg);
    // The step's deadline is faked and passes once the page has collapsed the track.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const answer = await evaluate(fn, arg);
      vi.advanceTimersByTime(3_000);
      return answer;
    } finally {
      vi.useRealTimers();
    }
  };
  await expect(
    capturePage(host, { viewport, limits: { maxEvaluateMs: 3_000 } }),
  ).rejects.toThrow(/collapse scroll tracks/);
  expect(
    await page.evaluate(
      () => document.querySelector('.story')!.getAttribute('style') ?? '',
    ),
  ).toBe('');
});

function storyAfter(intro: number): string {
  return `<!doctype html><style>body{margin:0}h1{margin:0}.intro{height:${intro}px}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}</style><div class="intro">Intro</div><main class="story"><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation</footer><script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY<${intro}?'Initial view':'Scene '+Math.floor((scrollY-${intro})/600));</script>`;
}
const truncated = (warnings: readonly { code: string }[]) =>
  warnings.some((warning) => warning.code === 'PAGE_TRUNCATED');

it('measures a collapsed page against the cap from its full height', async () => {
  // 2000 + 2400 + 600, less the 1800 distance, fits a 4000 cap.
  const page = await openPage(storyAfter(2000));
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), {
    viewport,
    limits: { maxPageHeight: 4000 },
  });
  expect(result.layerTree.root.rect.height).toBe(3200);
  expect(truncated(result.warnings)).toBe(false);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
});

it('truncates a collapsed page at the cap rather than below it', async () => {
  // 3000 + 2400 + 600 less 1800 is 4200: still over a 4000 cap.
  const page = await openPage(storyAfter(3000));
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), {
    viewport,
    limits: { maxPageHeight: 4000 },
  });
  expect(result.layerTree.root.rect.height).toBe(4000);
  expect(truncated(result.warnings)).toBe(true);
});

it('keeps what follows a collapsed story whose ancestor holds the page tall', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.wrap{height:3000px}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}</style><div class="wrap"><main class="story"><div class="stage"><h1>Initial view</h1></div></main></div><footer>Normal continuation</footer><script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));</script>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(result.layerTree.root.rect.height).toBe(3600);
  expect(occurrences(result.layerTree.root, 'Normal continuation')).toBe(1);
  expect(truncated(result.warnings)).toBe(false);
});

it('keeps the distance of a story pinned by its bottom edge', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{height:2400px}.spacer{height:1800px}.stage{position:sticky;bottom:0;height:600px;width:800px;background:#123}footer{height:600px}</style><main class="story"><div class="spacer"></div><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation</footer><script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));</script>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(result.layerTree.root.rect.height).toBe(3000);
  const scene = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  )?.interaction?.scrollScene;
  expect(scene).toBeDefined();
  expect(scene!.activeEnd - scene!.start).toBe(1800);
});

it('keeps the distance of a flex track whose collapse would shrink its stage', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{display:flex;flex-direction:column;height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}.spacer{height:1800px}footer{height:600px}</style><main class="story"><div class="stage"><h1>Initial view</h1></div><div class="spacer"></div></main><footer>Normal continuation</footer><script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));</script>`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  const owner = nodes(result.layerTree.root).find(
    (node) => node.interaction?.scrollScene,
  );
  expect(owner?.rect.height).toBe(600);
  const scene = owner?.interaction?.scrollScene;
  expect(scene && scene.activeEnd - scene.start).toBe(1800);
  expect(result.layerTree.root.rect.height).toBe(3000);
});

const storyScript = `<script>const label=document.querySelector('h1');addEventListener('scroll',()=>label.textContent=scrollY===0?'Initial view':'Scene '+Math.floor(scrollY/600));</script>`;
const storyDistance = (root: WebImportLayerNode) => {
  const scene = nodes(root).find((node) => node.interaction?.scrollScene)
    ?.interaction?.scrollScene;
  return scene && scene.activeEnd - scene.start;
};

it('keeps the distance of a story whose band a later sibling paints into', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{margin-top:-300px;height:600px;background:#345}</style><main class="story"><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation</footer>${storyScript}`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(storyDistance(result.layerTree.root)).toBe(1800);
  expect(result.layerTree.root.rect.height).toBe(2700);
});

it('keeps the distance of a story when an element below it would not move with it', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{height:600px}.badge{position:absolute;top:2600px;left:0;width:100px;height:40px;background:#c00}</style><main class="story"><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation</footer><div class="badge">Badge</div>${storyScript}`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(storyDistance(result.layerTree.root)).toBe(1800);
  expect(result.layerTree.root.rect.height).toBe(3000);
});

it('collapses a story when an element below it moves with what follows', async () => {
  const page = await openPage(
    `<!doctype html><style>body{margin:0}h1{margin:0}.story{height:2400px}.stage{position:sticky;top:0;height:600px;width:800px}footer{position:relative;height:600px}.badge{position:absolute;top:200px;left:0;width:100px;height:40px;background:#c00}</style><main class="story"><div class="stage"><h1>Initial view</h1></div></main><footer>Normal continuation<div class="badge">Badge</div></footer>${storyScript}`,
  );
  pages.push(page);
  const result = await capturePage(playwrightTestHost(page), { viewport });
  expect(storyDistance(result.layerTree.root)).toBe(0);
  expect(result.layerTree.root.rect.height).toBe(1200);
});
